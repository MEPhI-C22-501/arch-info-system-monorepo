"""Scope execution-step attachments to their run result."""

import sqlalchemy as sa
from alembic import op

revision = "0002_attachment_step"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("attachment", sa.Column("step_id", sa.Uuid(), nullable=True))


def downgrade():
    op.drop_column("attachment", "step_id")
