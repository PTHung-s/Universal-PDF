"""Add private PDF document and revision tables."""

from alembic import op
from db.models.pdf import PdfDocument, PdfRevision

PDF_TABLES = (PdfDocument.__table__, PdfRevision.__table__)

revision = "0022_pdf_workspace"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    for table in PDF_TABLES:
        table.create(op.get_bind(), checkfirst=True)


def downgrade():
    for table in reversed(PDF_TABLES):
        table.drop(op.get_bind(), checkfirst=True)
