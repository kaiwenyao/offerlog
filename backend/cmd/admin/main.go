package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"

	"offerlog/backend/db"
	"offerlog/backend/internal/identity"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	args := os.Args[1:]
	if len(args) > 0 {
		if args[0] != "create-user" {
			fmt.Fprintf(os.Stderr, "unsupported command %q; expected create-user\n", args[0])
			os.Exit(2)
		}
		args = args[1:]
	}
	fs := flag.NewFlagSet("api-admin", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	email := fs.String("email", "", "user email")
	password := fs.String("password", "", "user password (min 10 bytes)")
	name := fs.String("name", "", "display name")
	ifNotExists := fs.Bool("if-not-exists", false, "succeed without changing password if email already exists")
	if err := fs.Parse(args); err != nil || *email == "" || *password == "" {
		if err == nil {
			fmt.Fprintln(os.Stderr, "usage: api-admin create-user -email <email> -password <password> [-name <name>] [-if-not-exists]")
		}
		os.Exit(2)
	}
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is required")
		os.Exit(1)
	}
	if *name == "" {
		*name = *email
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		fatal(err)
	}
	svc, err := identity.NewService(pool, identity.Config{CSRFSecret: uuid.NewString(), SessionTTL: time.Hour})
	if err != nil {
		fatal(err)
	}
	user, _, err := svc.CreateUser(ctx, *email, *password, *name, *ifNotExists)
	if err != nil {
		fatal(err)
	}
	fmt.Printf("user ready: id=%s email=%s\n", user.ID, user.Email)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(1)
}
