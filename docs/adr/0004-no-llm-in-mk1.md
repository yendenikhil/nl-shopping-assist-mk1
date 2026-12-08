# No LLM in mk1

Matching unbranded Items ("milk bio") to Products, and scoring cross-Store Matches, use fuzzy text matching only in mk1. Together with the user's confirmations, this may be good enough. It also keeps the system free of API keys, per-call costs and non-determinism. LLM matching (the Claude API, or a local model) is the planned next step if fuzzy results prove weak, and should slot in behind the same matching interface.
