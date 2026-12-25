-- Set when the access token from a refresh is first used: after that, the previous refresh token is never answered again.
ALTER TABLE oauth_refresh_token ADD COLUMN IF NOT EXISTS rotation_answer_used_at timestamp;
