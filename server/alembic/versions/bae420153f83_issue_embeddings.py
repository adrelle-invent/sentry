"""Invalidate stale issue vectors and lease background embedding jobs."""

from alembic import op

revision = "bae420153f83"
down_revision = "04cd8a759fb0"


def upgrade():
    op.execute("""ALTER TABLE issues ADD COLUMN embedding_space varchar(64),
        ADD COLUMN embedding_retry_at timestamptz""")
    op.execute("""CREATE FUNCTION invalidate_issue_embedding() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            NEW.embedding=NULL;
            NEW.embedding_space=NULL;
            NEW.embedding_retry_at=NULL;
            RETURN NEW;
        END $$""")
    op.execute("""CREATE TRIGGER invalidate_issue_embedding BEFORE UPDATE OF title,root_cause ON issues
        FOR EACH ROW WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.root_cause IS DISTINCT FROM NEW.root_cause)
        EXECUTE FUNCTION invalidate_issue_embedding()""")


def downgrade():
    op.execute("DROP TRIGGER invalidate_issue_embedding ON issues")
    op.execute("DROP FUNCTION invalidate_issue_embedding()")
    op.drop_column("issues", "embedding_space")
    op.drop_column("issues", "embedding_retry_at")
