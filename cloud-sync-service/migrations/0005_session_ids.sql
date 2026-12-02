-- A public id for each session, so the account can list its signed-in devices and sign one out
-- without ever handing out the token hash. Sessions from before this get a random id here.
ALTER TABLE sessions ADD COLUMN id TEXT;
UPDATE sessions SET id = lower(hex(randomblob(16))) WHERE id IS NULL;
CREATE UNIQUE INDEX sessions_id ON sessions(id);
