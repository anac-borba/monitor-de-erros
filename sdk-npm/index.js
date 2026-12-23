import './monitor.js';

export const Monitor = globalThis.Monitor;
export const { init, capture, breadcrumb, setUser } = Monitor;
export default Monitor;
