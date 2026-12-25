"""Private PDF workspaces and immutable revision receipts."""

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, UniqueConstraint

from db.models._base import Base


class PdfDocument(Base):
    __tablename__ = "pdf_documents"

    id = Column(String(36), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)


class PdfRevision(Base):
    __tablename__ = "pdf_revisions"
    __table_args__ = (UniqueConstraint("document_id", "command_id"),)

    document_id = Column(String(36), ForeignKey("pdf_documents.id", ondelete="CASCADE"), primary_key=True)
    version = Column(Integer, primary_key=True)
    blob = Column(String(32), nullable=False, unique=True)
    sha256 = Column(String(64), nullable=False)
    size = Column(Integer, nullable=False)
    operation = Column(String(128), nullable=False)
    command_id = Column(String(128))
    request_hash = Column(String(64))
    created_at = Column(DateTime, nullable=False)


PDF_TABLES = (PdfDocument.__table__, PdfRevision.__table__)
