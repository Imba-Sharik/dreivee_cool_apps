from django.core.management.base import BaseCommand, CommandError
from django.db import ProgrammingError

from voice.rag.indexer import index_documents
from voice.rag.embeddings import EMBEDDING_MODEL
from voice.rag.models import RagDocument, RagEmbedding


class Command(BaseCommand):
    help = "Incrementally index RAG documents; never runs in the request path."

    def add_arguments(self, parser):
        parser.add_argument("--source")
        parser.add_argument("--limit", type=int, default=100)
        parser.add_argument("--dimensions", type=int, default=512, choices=(256, 512, 1536))
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        if options["limit"] < 1:
            raise CommandError("--limit must be positive")
        query = RagDocument.objects.filter(status=RagDocument.Status.ACTIVE).order_by("id")
        if options.get("source"):
            query = query.filter(source__name=options["source"])
        try:
            documents = list(query[:options["limit"]])
        except ProgrammingError as exc:
            raise CommandError("RAG storage migration is not applied; run migrate only in an approved environment.") from exc
        if options["dry_run"]:
            current = set(RagEmbedding.objects.filter(document__in=documents, model=EMBEDDING_MODEL,
                dimensions=options["dimensions"], content_hash__in=[item.content_hash for item in documents]
            ).values_list("document_id", "content_hash"))
            selected = sum((item.id, item.content_hash) not in current for item in documents)
            self.stdout.write(f"Would inspect {len(documents)} documents; would vectorize {selected}.")
            return
        self.stdout.write(str(index_documents(documents, dimensions=options["dimensions"])))