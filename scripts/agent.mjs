// Compatibilidade: re-exporta helpers do novo motor multi-agente em scripts/agents.mjs
export {
  AGENT_PROFILES,
  oddTier,
  segKey,
  segLabel,
  segWeight,
  loadAgents,
  selectAgentPicks,
  reviewAllAgents,
} from './agents.mjs';
import { loadAgents, reviewAllAgents, AGENT_PROFILES } from './agents.mjs';

export const DEFAULT_STRATEGY = { ...AGENT_PROFILES.find((p) => p.id === 'valor').baseStrategy };

export function loadAgent(path) {
  const st = loadAgents(path);
  return st.agents.find((a) => a.id === 'valor') || st.agents[0];
}

export function runDailyReview(agent, sim, settledNow) {
  const st = { updatedAt: Date.now(), agents: [agent] };
  reviewAllAgents(st, sim, settledNow);
  return agent.journal[0];
}
