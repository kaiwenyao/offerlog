# OfferLog local Docker stack (rewritten backend, new /api contract).
#
#   cp .env.example .env
#   make up      # start postgres + api + worker on fresh pgdata_v2 and create seed account
#   make down    # remove current stack containers and declared volumes (data loss!)

COMPOSE := docker compose -f deploy/compose.local.yaml $(if $(wildcard .env),--env-file .env)

seedkey = sed -n 's/^[[:space:]]*$(1)[[:space:]]*=//p' .env 2>/dev/null | tail -n 1 | sed 's/^[[:space:]]*//; s/^"//; s/"$$//; s/[[:space:]]*$$//'
seedval = $(if $(shell $(call seedkey,$(1))),$(shell $(call seedkey,$(1))),$(2))
SEED_ON       := $(call seedval,SEED_USER,1)
SEED_EMAIL    := $(call seedval,SEED_USER_EMAIL,demo@offerlog.local)
SEED_PASSWORD := $(call seedval,SEED_USER_PASSWORD,offerlog-demo-1234)
SEED_NAME     := $(call seedval,SEED_USER_NAME,Demo User)

.PHONY: help up down

help:
	@echo "offerlog (new backend /api):"
	@echo "  up    start local stack and seed test account (fresh pgdata_v2 volume)"
	@echo "  down  stop stack and remove its declared volumes (legacy undeclared volumes stay)"

up:
	@test -f .env || { echo "缺少 .env：请先执行 cp .env.example .env"; exit 1; }
	@$(COMPOSE) up -d --build || { \
		echo "启动失败：请查看 docker compose -f deploy/compose.local.yaml logs api postgres"; \
		echo "若提示表已存在或迁移冲突，说明连到了非空旧库；新后端只接受全新空库，不会自动删旧表。"; \
		exit 1; }
	@ok=""; for i in $$(seq 1 60); do curl -fsS -o /dev/null http://127.0.0.1:8080/health/ready && { ok=1; break; }; sleep 1; done; \
	if [ -z "$$ok" ]; then \
		echo "api /health/ready 60 秒内未就绪："; \
		$(COMPOSE) logs --tail=50 api; \
		exit 1; \
	fi
	@if [ "$(SEED_ON)" != "0" ]; then \
		$(COMPOSE) exec -T api /app/api-admin create-user \
			-email '$(SEED_EMAIL)' -password '$(SEED_PASSWORD)' -name '$(SEED_NAME)' \
			-if-not-exists || { echo "建测试账号失败"; exit 1; }; \
	fi
	@echo "OfferLog 新后端已就绪：http://localhost:8080/health/ready"
	@if [ "$(SEED_ON)" != "0" ]; then \
		echo "测试账号：$(SEED_EMAIL) / $(SEED_PASSWORD)"; \
	fi
	@echo "提示：当前前端尚未改接新 /api 契约；请用 api/openapi.yaml 或 node scripts/smoke.cjs 验收后端。"

down:
	$(COMPOSE) down -v --remove-orphans
	@echo "当前 Compose 容器与声明的卷已移除（未声明的旧卷保持不动）。"
