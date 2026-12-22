CREATE TABLE users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT users_email_normalized CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254)
);

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);

CREATE TABLE applications (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company TEXT NOT NULL CHECK (length(btrim(company)) BETWEEN 1 AND 300),
    position TEXT NOT NULL CHECK (length(btrim(position)) BETWEEN 1 AND 300),
    job_url TEXT NOT NULL DEFAULT '' CHECK (length(job_url) <= 2048),
    job_description TEXT NOT NULL DEFAULT '' CHECK (length(job_description) <= 100000),
    notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 20000),
    current_status TEXT NOT NULL DEFAULT 'APPLIED' CHECK (current_status IN ('APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER')),
    status_changed_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX applications_user_status_idx ON applications(user_id, current_status);
CREATE INDEX applications_user_created_idx ON applications(user_id, created_at DESC, id DESC);
CREATE INDEX applications_user_updated_idx ON applications(user_id, updated_at DESC);

CREATE TABLE application_status_changes (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    from_status TEXT CHECK (from_status IN ('APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER')),
    to_status TEXT NOT NULL CHECK (to_status IN ('APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER')),
    changed_at TIMESTAMPTZ NOT NULL,
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 4000),
    CHECK (from_status IS NULL OR from_status <> to_status)
);
CREATE UNIQUE INDEX application_status_initial_once_idx ON application_status_changes(application_id) WHERE from_status IS NULL;
CREATE INDEX application_status_changes_order_idx ON application_status_changes(application_id, changed_at, id);

CREATE TABLE application_events (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('OA_RECEIVED', 'OA_COMPLETED', 'INTERVIEW_INVITED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED')),
    occurred_at TIMESTAMPTZ NOT NULL,
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 4000),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT application_events_id_app_unique UNIQUE (id, application_id)
);
CREATE INDEX application_events_order_idx ON application_events(application_id, occurred_at, id);
CREATE INDEX application_events_type_idx ON application_events(application_id, type);

CREATE TABLE attachments (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    filename TEXT NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
    content_type TEXT NOT NULL CHECK (length(content_type) BETWEEN 1 AND 150),
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    object_key TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX attachments_user_created_idx ON attachments(user_id, created_at DESC, id DESC);
CREATE INDEX attachments_application_idx ON attachments(application_id);

CREATE TABLE reminders (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    lead_seconds BIGINT NOT NULL CHECK (lead_seconds >= 0 AND lead_seconds <= 6048000),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT reminders_user_event_unique UNIQUE (user_id, event_id),
    CONSTRAINT reminders_event_app_fk FOREIGN KEY (event_id, application_id)
        REFERENCES application_events(id, application_id) ON DELETE CASCADE
);
CREATE INDEX reminders_due_idx ON reminders(enabled, sent_at, event_id);

CREATE TABLE notifications (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    reminder_id UUID REFERENCES reminders(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind = 'INTERVIEW_REMINDER'),
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
    body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
    dedupe_key TEXT NOT NULL UNIQUE,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX notifications_user_created_idx ON notifications(user_id, created_at DESC, id DESC);
CREATE INDEX notifications_user_unread_idx ON notifications(user_id, read_at);

CREATE TABLE user_preferences (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    default_reminder_lead_seconds BIGINT NOT NULL DEFAULT 86400 CHECK (default_reminder_lead_seconds >= 0 AND default_reminder_lead_seconds <= 6048000),
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE snippets (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
    content TEXT NOT NULL CHECK (length(content) <= 100000),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX snippets_user_updated_idx ON snippets(user_id, updated_at DESC, id DESC);

CREATE TABLE saved_views (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    statuses TEXT[] NOT NULL DEFAULT '{}' CHECK (statuses <@ ARRAY['APPLIED', 'IN_PROGRESS', 'REJECTED', 'OFFER']::TEXT[]),
    event_types TEXT[] NOT NULL DEFAULT '{}' CHECK (event_types <@ ARRAY['OA_RECEIVED', 'OA_COMPLETED', 'INTERVIEW_INVITED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED']::TEXT[]),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT saved_views_user_name_unique UNIQUE (user_id, name)
);
