'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { onOverlayMouseDown, onOverlayClick } from '@/lib/overlayClose'
import { NOVEDADES, EVENTO_ABRIR, EVENTO_CAMBIO, leerVistas, pendientes, marcarVistas, type Novedad } from '@/lib/novedades'

// Recuadro "Hay novedades" + panel con qué cambió y por qué.
// - Sale solo cuando hay novedades sin leer en este dispositivo (abajo a la
//   izquierda en la compu, arriba de la barra de abajo en el celular; el
//   aviso de pedidos nuevos va a la derecha y por encima).
// - «Después» lo esconde hasta la próxima vez que se abra el sistema.
// - «Entendido» las marca leídas y no vuelve a salir.
// - Desde el menú («Novedades») se abre el historial completo cuando se quiera.

const TXT = '#1A1210', MUTED = '#6B5D55', DIM = '#A89888', BORDE = '#DDD0C0', CREMA = '#F5F1EC'
const CLAVE_DESPUES = 'gv_novedades_despues'

const fechaCorta = (f: string) => new Date(f + 'T12:00:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace('.', '')

// Cantidad de novedades sin leer (para el punto en el menú).
export function useNovedadesSinLeer(): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    const leer = () => setN(pendientes(leerVistas()).length)
    leer()
    window.addEventListener(EVENTO_CAMBIO, leer)
    window.addEventListener('storage', leer)
    return () => { window.removeEventListener(EVENTO_CAMBIO, leer); window.removeEventListener('storage', leer) }
  }, [])
  return n
}

export function abrirNovedades() { window.dispatchEvent(new Event(EVENTO_ABRIR)) }

export default function Novedades({ color }: { color: string }) {
  const [sinLeer, setSinLeer] = useState<Novedad[]>([])
  const [despues, setDespues] = useState(true) // arranca escondido hasta leer el storage
  const [abierto, setAbierto] = useState(false)
  const [ayuda, setAyuda] = useState(false)
  const botonCerrar = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const leer = () => setSinLeer(pendientes(leerVistas()))
    leer()
    try { setDespues(sessionStorage.getItem(CLAVE_DESPUES) === '1') } catch { setDespues(false) }
    const abrir = () => { leer(); setAbierto(true) }
    window.addEventListener(EVENTO_ABRIR, abrir)
    window.addEventListener(EVENTO_CAMBIO, leer)
    return () => { window.removeEventListener(EVENTO_ABRIR, abrir); window.removeEventListener(EVENTO_CAMBIO, leer) }
  }, [])

  useEffect(() => {
    if (!abierto) return
    botonCerrar.current?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [abierto])

  function postergar() {
    try { sessionStorage.setItem(CLAVE_DESPUES, '1') } catch { /* sin storage */ }
    setDespues(true)
  }
  function entendido() {
    marcarVistas(sinLeer.map(n => n.id))
    setAbierto(false)
  }

  const idsSinLeer = new Set(sinLeer.map(n => n.id))
  // En el panel: primero lo nuevo; si se abrió desde el menú sin nada nuevo, todo el historial.
  const lista = sinLeer.length ? sinLeer : NOVEDADES
  const viejas = sinLeer.length ? NOVEDADES.filter(n => !idsSinLeer.has(n.id)) : []

  return (
    <>
      <style>{`
        .nov-card { position: fixed; left: 256px; bottom: 20px; z-index: 300; width: min(360px, calc(100vw - 272px)); }
        @media (max-width: 767px) { .nov-card { left: 12px; right: 12px; width: auto; bottom: calc(76px + env(safe-area-inset-bottom)); } }
        @keyframes nov-entra { from { transform: translateY(16px); opacity: 0 } to { transform: none; opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { .nov-card { animation: none !important } }
        .nov-btn:focus-visible { outline: 3px solid ${color}55; outline-offset: 2px }
      `}</style>

      {/* Recuadro chico: hay novedades sin leer */}
      {sinLeer.length > 0 && !despues && !abierto && (
        <div className="nov-card" role="status" style={{
          background: '#fff', borderRadius: 14, border: `1px solid ${BORDE}`, borderTop: `4px solid ${color}`,
          boxShadow: '0 14px 40px rgba(26,18,16,.20)', padding: '14px 16px', animation: 'nov-entra .3s ease-out',
        }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color }}>
            {sinLeer.length === 1 ? 'Hay una novedad en el sistema' : `Hay ${sinLeer.length} novedades en el sistema`}
          </div>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: TXT, marginTop: 4, lineHeight: 1.35 }}>{sinLeer[0].titulo}</div>
          {sinLeer.length > 1 && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>y {sinLeer.length - 1} {sinLeer.length - 1 === 1 ? 'mejora más' : 'mejoras más'}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className="nov-btn" onClick={() => setAbierto(true)} style={{ flex: 1, minHeight: 44, background: color, color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
              Ver qué cambió
            </button>
            <button className="nov-btn" onClick={postergar} style={{ minHeight: 44, padding: '0 14px', background: '#fff', border: `1px solid ${BORDE}`, borderRadius: 10, fontSize: 13, color: TXT, cursor: 'pointer' }}>
              Después
            </button>
          </div>
        </div>
      )}

      {/* Panel con el detalle */}
      {abierto && (
        <div onMouseDown={onOverlayMouseDown} onClick={e => onOverlayClick(e, () => setAbierto(false))}
          style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(26,18,16,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div role="dialog" aria-modal="true" aria-labelledby="nov-titulo" style={{
            background: '#fff', borderRadius: 16, width: 'min(600px, 100%)', maxHeight: 'min(86vh, 760px)', display: 'flex', flexDirection: 'column',
            boxShadow: '0 24px 70px rgba(26,18,16,.35)', overflow: 'hidden',
          }}>
            <div style={{ padding: '16px 18px 12px', borderBottom: `1px solid ${BORDE}`, display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 id="nov-titulo" style={{ fontSize: 18, fontWeight: 800, color: TXT, margin: 0 }}>Novedades del sistema</h2>
              <button className="nov-btn" onClick={() => setAyuda(a => !a)} aria-expanded={ayuda} aria-label="¿Qué es esto?"
                style={{ width: 32, height: 32, borderRadius: '50%', border: `1px solid ${BORDE}`, background: ayuda ? CREMA : '#fff', color, fontWeight: 800, cursor: 'pointer', fontSize: 14 }}>?</button>
              <button ref={botonCerrar} className="nov-btn" onClick={() => setAbierto(false)} aria-label="Cerrar"
                style={{ marginLeft: 'auto', width: 44, height: 44, border: 'none', background: 'none', fontSize: 24, color: DIM, cursor: 'pointer', lineHeight: 1 }}>×</button>
            </div>
            {ayuda && (
              <div style={{ background: '#FBF3E7', borderBottom: '1px solid #E0C89A', padding: '10px 18px', fontSize: 13, color: '#4A3A2A', lineHeight: 1.5 }}>
                Acá se anota cada mejora del sistema y el motivo. Aparece sola la primera vez que entrás después de una actualización. Al tocar <b>Entendido</b> deja de salir en este celular o compu. La podés volver a abrir cuando quieras desde <b>Novedades</b> en el menú.
              </div>
            )}

            <div style={{ overflowY: 'auto', padding: '6px 18px 10px' }}>
              {lista.map(n => <Item key={n.id} n={n} nueva={idsSinLeer.has(n.id)} color={color} cerrar={() => setAbierto(false)} />)}
              {viejas.length > 0 && (
                <>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: DIM, margin: '16px 0 2px' }}>Anteriores</div>
                  {viejas.map(n => <Item key={n.id} n={n} nueva={false} color={color} cerrar={() => setAbierto(false)} />)}
                </>
              )}
            </div>

            <div style={{ padding: '12px 18px', borderTop: `1px solid ${BORDE}`, display: 'flex', justifyContent: 'flex-end' }}>
              {sinLeer.length > 0 ? (
                <button className="nov-btn" onClick={entendido} style={{ minHeight: 44, padding: '0 22px', background: color, color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
                  Entendido
                </button>
              ) : (
                <button className="nov-btn" onClick={() => setAbierto(false)} style={{ minHeight: 44, padding: '0 22px', background: '#fff', border: `1px solid ${BORDE}`, borderRadius: 10, fontSize: 14, color: TXT, cursor: 'pointer' }}>
                  Cerrar
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Item({ n, nueva, color, cerrar }: { n: Novedad; nueva: boolean; color: string; cerrar: () => void }) {
  return (
    <article style={{ padding: '14px 0', borderBottom: `1px solid #F0EBE5` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 11.5, color: MUTED, background: CREMA, borderRadius: 99, padding: '2px 9px', fontWeight: 600 }}>{fechaCorta(n.fecha)}</span>
        {nueva && <span style={{ fontSize: 10.5, fontWeight: 800, color: '#fff', background: color, borderRadius: 99, padding: '2px 8px', letterSpacing: '.04em' }}>NUEVO</span>}
      </div>
      <h3 style={{ fontSize: 15.5, fontWeight: 700, color: TXT, margin: '0 0 6px', lineHeight: 1.35 }}>{n.titulo}</h3>
      <p style={{ fontSize: 13.5, color: TXT, margin: '0 0 6px', lineHeight: 1.5 }}><b>Qué cambió:</b> {n.que}</p>
      <p style={{ fontSize: 13.5, color: MUTED, margin: 0, lineHeight: 1.5 }}><b>Por qué:</b> {n.porque}</p>
      {n.ruta && (
        <Link href={n.ruta} onClick={cerrar} className="nov-btn" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 36, marginTop: 6, fontSize: 13, fontWeight: 700, color }}>
          {n.rutaTexto || 'Ir a verlo'} →
        </Link>
      )}
    </article>
  )
}
