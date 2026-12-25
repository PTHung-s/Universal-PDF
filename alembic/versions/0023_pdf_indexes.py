"""Add optional extracted text checkpoints. Downgrade discards only derived indexes."""
from alembic import op
from db.models.pdf import PdfIndex

revision = '0023_pdf_indexes'
down_revision = '0022_pdf_workspace'
branch_labels = depends_on = None


def upgrade():
    PdfIndex.__table__.create(op.get_bind(), checkfirst=True)


def downgrade():
    PdfIndex.__table__.drop(op.get_bind(), checkfirst=True)
