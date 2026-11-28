import { useState } from 'react';
import { SCENARIOS, setScenario } from '../mocks/scenarios.js';
import { resetMockState } from '../mocks/handlers.js';

export function MockPanel() {
  const [scenario, setCurrent] = useState('normal');
  return <details className="qb-mock-panel"><summary>模拟场景</summary><label>场景<select aria-label="模拟场景" value={scenario} onChange={event => { setCurrent(event.target.value); setScenario(event.target.value); }}>{SCENARIOS.map(name => <option key={name}>{name}</option>)}</select></label><button type="button" onClick={() => { resetMockState(scenario); window.dispatchEvent(new Event('qoderbot:mock-reset')); }}>重置模拟连接</button><p>仅合成数据 · demo-pat-a / demo-pat-b</p></details>;
}
