-- 콘텐츠(projects)는 지우면 deleted_at(ISO UTC)만 채운다. 목록·조회는 projects_live(deleted_at IS NULL)를 읽는다.
ALTER TABLE projects ADD COLUMN deleted_at TEXT;
CREATE INDEX IF NOT EXISTS projects_user_live ON projects(user_id, deleted_at);
CREATE VIEW IF NOT EXISTS projects_live AS SELECT * FROM projects WHERE deleted_at IS NULL;
