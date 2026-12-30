export class RagService {
  constructor({ retriever, retrievalConfig }) {
    this.retriever = retriever;
    this.minScore = retrievalConfig.minScore ?? 0.12;
  }

  async retrieve(query, options = {}) {
    const result = await this.retriever.search(query, options);
    const topScore = result.results[0]?.score ?? 0;
    return {
      ...result,
      confidence: topScore >= this.minScore ? 'high' : 'low',
      topScore
    };
  }

  stats() {
    return this.retriever.stats();
  }
}
