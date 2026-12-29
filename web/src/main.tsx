import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CLIENTE } from './cliente.ts';
import { ProveedorAvisos } from './ui';
import './estilos.css';

document.documentElement.style.setProperty('--acento', CLIENTE.color);
document.documentElement.style.setProperty('--sobre-acento', CLIENTE.color_texto);
// Tema de la marca (opcional, de cliente.json): colores del fondo y los paneles, y la letra de los títulos.
const tema = (CLIENTE as { tema?: Record<string, string> }).tema ?? {};
for (const [k, v] of Object.entries(tema)) {
  if (k !== 'fuente_titulos') document.documentElement.style.setProperty(`--${k.replace('_', '-')}`, v);
}
if (tema.fondo) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tema.fondo);
if (tema.fuente_titulos) {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(tema.fuente_titulos).replace(/%20/g, '+')}:wght@600&display=swap`;
  document.head.appendChild(l);
  document.documentElement.style.setProperty('--fuente-titulos', `'${tema.fuente_titulos}', Georgia, serif`);
}

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <ProveedorAvisos>
      <App />
    </ProveedorAvisos>
  </StrictMode>,
);
