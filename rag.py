import os
os.environ["ANONYMIZED_TELEMETRY"] = "False"

import google.generativeai as genai
import chromadb


def chunk_text(text: str, chunk_size: int = 800, overlap: int = 100) -> list:

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]

    # try single newlines
    if len(paragraphs) <= 1 and len(text) > chunk_size:
        paragraphs = [p.strip() for p in text.split("\n") if p.strip()]

    # do sentence-level splitting
    if len(paragraphs) <= 1 and len(text) > chunk_size:
        import re
        sentences = re.split(r'(?<=[.!?])\s+', text)
        paragraphs = sentences

    raw_chunks = []
    current_chunk = ""

    for para in paragraphs:
        if not para:
            continue

        if len(current_chunk) + len(para) + 2 < chunk_size:
            current_chunk = (current_chunk + "\n\n" + para).strip()
        else:
            if current_chunk:
                raw_chunks.append(current_chunk)

            # If para itself is too long then split by sentences
            if len(para) > chunk_size:
                import re
                sentences = re.split(r'(?<=[.!?])\s+', para)
                sub_chunk = ""
                for sent in sentences:
                    if len(sub_chunk) + len(sent) + 1 < chunk_size:
                        sub_chunk = (sub_chunk + " " + sent).strip()
                    else:
                        if sub_chunk:
                            raw_chunks.append(sub_chunk)
                        sub_chunk = sent
                if sub_chunk:
                    current_chunk = sub_chunk
                else:
                    current_chunk = ""
            else:
                current_chunk = para

    if current_chunk:
        raw_chunks.append(current_chunk)

    # Ensure at least one chunk exists
    if not raw_chunks:
        raw_chunks = [text[:chunk_size]] if text else [""]

    if overlap > 0 and len(raw_chunks) > 1:
        overlapped = [raw_chunks[0]]
        for i in range(1, len(raw_chunks)):
            prev_tail = raw_chunks[i - 1][-overlap:]
            overlapped.append(prev_tail + " ... " + raw_chunks[i])
        raw_chunks = overlapped

    return raw_chunks


class GeminiEmbedder(chromadb.EmbeddingFunction):

    def __call__(self, input):
        embeddings = []
        batch_size = 20
        for i in range(0, len(input), batch_size):
            batch = input[i : i + batch_size]
            for text in batch:
                result = genai.embed_content(
                    model="models/gemini-embedding-001", 
                    content=text,
                    task_type="retrieval_document",
                )
                embeddings.append(result["embedding"])
        return embeddings


class StudyRAG:
    #RAG pipeline for study material

    def __init__(self):
        self.client = chromadb.Client()
        self.embedder = GeminiEmbedder()

    def ingest(self, collection_name: str, text: str) -> dict:
        """Chunk text, embed, and store in ChromaDB."""
        # Delete existing collection if present
        try:
            self.client.delete_collection(collection_name)
        except Exception:
            pass

        chunks = chunk_text(text)
        collection = self.client.create_collection(
            name=collection_name,
            embedding_function=self.embedder,
        )

        ids = [f"chunk_{i}" for i in range(len(chunks))]
        collection.add(documents=chunks, ids=ids)

        return {"num_chunks": len(chunks), "collection_name": collection_name}

    def retrieve(self, collection_name: str, query: str, n_results: int = 5) -> list:
           
        collection = self.client.get_collection(
            name=collection_name,
            embedding_function=self.embedder,
        )

        count = collection.count()
        if count == 0:
            return []

        query_result = genai.embed_content(
            model="models/gemini-embedding-001",  # text-embedding-004
            content=query,
            task_type="retrieval_query",
        )

        results = collection.query(
            query_embeddings=[query_result["embedding"]],
            n_results=min(n_results, count),
        )

        return results["documents"][0] if results["documents"] else []

    def retrieve_all(self, collection_name: str) -> list:
        # to retrieve all the docs
        collection = self.client.get_collection(
            name=collection_name,
            embedding_function=self.embedder,
        )
        result = collection.get()
        return result["documents"] if result["documents"] else []

    def get_context(self, collection_name: str, query: str, n_results: int = 5) -> str:
        #Retrieve and join chunks into a single context string
        chunks = self.retrieve(collection_name, query, n_results)
        return "\n\n---\n\n".join(chunks)

    def get_full_context(self, collection_name: str) -> str:
        #Get all chunks joined as context
        chunks = self.retrieve_all(collection_name)
        return "\n\n---\n\n".join(chunks)
