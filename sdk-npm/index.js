// O SDK é um script de navegador que cria window.Monitor; aqui ele vira um módulo.
import './monitor.js';

export const Monitor = globalThis.Monitor;
export const { init, capture, breadcrumb, setUser } = Monitor;
export default Monitor;
