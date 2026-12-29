export const dynamic = 'force-dynamic'
import { NextRequest } from 'next/server'
import { supabase } from '@/lib/supabase'
import { esc } from '@/lib/html'
import { errorHtml } from '@/lib/comprobanteVentaHtml'
import { labelComprobante } from '@/lib/labelComprobante'
import { esAjusteEdicion } from '@/lib/cobrosResumen'

// Resumen de cuenta corriente para darle al cliente: qué comprobantes tiene
// sin pagar, cuánto debe en total y los pagos que se le registraron en los
// últimos días. Se abre desde la ficha del cliente, desde Clientes → Cta. Cte.
// y desde Cobranzas.
//
// El total es clientes.saldo — el mismo saldo que muestra la ficha y que
// figura como "Saldo restante" en cada recibo que ya se le dio al cliente —,
// así el resumen nunca contradice un papel anterior. Si el saldo no se
// explica entero con comprobantes abiertos (deuda cargada a mano, pagos a
// cuenta, devoluciones), la diferencia va en un renglón aparte, a la vista.

const EMPRESAS_DATA: Record<string, { nombre: string; cuit: string; domicilio: string; telefono: string; logoPath: string }> = {
  aroma: { nombre: 'Aroma de Vid', cuit: '20-26600984-5', domicilio: 'Roca 2787, Mar del Plata', telefono: '', logoPath: '/logos/aroma.jpg' },
  lavid: { nombre: 'MDP La Vid Consultora S.R.L.', cuit: '30-71762144-8', domicilio: 'Roca 2787, Mar del Plata', telefono: '+54 9 11 3787-6877', logoPath: '/logos/lavid.png' },
}
const TZ = 'America/Argentina/Buenos_Aires'
const DIAS_PAGOS = 90

const html = (cuerpo: string, status = 200) => new Response(cuerpo, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
const moneda = (n: number) => '$' + (n ?? 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' })
const dias = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))
const r2 = (n: number) => Math.round(n * 100) / 100

// Celular argentino para wa.me: 549 + característica + número (10 dígitos).
// Acepta lo que venga cargado: espacios, guiones, 0 adelante, 15, +54.
// Un fijo sin característica (7 u 8 dígitos) no sirve para WhatsApp.
function celularWa(telefono: string | null | undefined): string | null {
  let tel = (telefono || '').replace(/\D/g, '')
  if (tel.startsWith('549') && tel.length === 13) return tel
  if (tel.startsWith('54')) tel = tel.slice(2)
  if (tel.startsWith('9') && tel.length === 11) tel = tel.slice(1)
  if (tel.startsWith('0')) tel = tel.slice(1)
  if (tel.length === 12) {
    for (const i of [3, 2, 4]) if (tel.slice(i, i + 2) === '15') { tel = tel.slice(0, i) + tel.slice(i + 2); break }
  }
  return tel.length === 10 ? '549' + tel : null
}

export async function GET(req: NextRequest) {
  const clienteId = req.nextUrl.searchParams.get('cliente_id')
  const empresaKey = req.nextUrl.searchParams.get('empresa') === 'lavid' ? 'lavid' : 'aroma'
  if (!clienteId) return html(errorHtml('Falta elegir el cliente. Volvé a la ficha del cliente y tocá «Imprimir resumen».'), 400)

  const { data: cliente, error: errCli } = await supabase
    .from('clientes')
    .select('id, nombre, apellido, razon_social, cuit, telefono, direccion, saldo, portal_datos')
    .eq('id', clienteId)
    .maybeSingle()
  if (errCli) return html(errorHtml('No se pudo leer el cliente. Revisá la conexión y probá de nuevo.'), 500)
  if (!cliente) return html(errorHtml('No encontramos ese cliente. Puede que lo hayan borrado.'), 404)

  const desdePagos = new Date(Date.now() - DIAS_PAGOS * 86400000).toISOString()
  const [{ data: ventas, error: errV }, { data: movs, error: errM }] = await Promise.all([
    supabase.from('ventas')
      .select('id, numero, tipo, total, monto_pagado, created_at, facturado, nro_cbte_afip, empresa, estado')
      .eq('cliente_id', clienteId)
      .eq('estado_pago', 'cuenta_corriente')
      .in('tipo', ['presupuesto', 'remito', 'factura'])
      .order('created_at', { ascending: true }),
    supabase.from('movimientos_cta_cte')
      .select('id, tipo, monto, concepto, created_at, empresa')
      .eq('cliente_id', clienteId)
      .in('tipo', ['cobro', 'pago', 'nota_credito'])
      .gte('created_at', desdePagos)
      .order('created_at', { ascending: false }),
  ])
  if (errV || errM) return html(errorHtml('No se pudieron leer los movimientos del cliente. Probá de nuevo en un rato.'), 500)

  // Comprobantes abiertos: total - lo ya cobrado (mismo criterio que Cobranzas).
  const abiertos = (ventas || [])
    .filter(v => v.estado !== 'cancelado')
    .map(v => ({ ...v, pendiente: r2((v.total || 0) - (v.monto_pagado || 0)) }))
    .filter(v => v.pendiente > 0.01)
  const pendienteGlobal = abiertos.reduce((a, v) => a + v.pendiente, 0)
  const lista = abiertos.filter(v => v.empresa === empresaKey)
  const pendienteLista = lista.reduce((a, v) => a + v.pendiente, 0)

  const saldo = r2(cliente.saldo || 0)
  // Lo del saldo que no explican los comprobantes abiertos (de cualquiera de
  // las dos empresas): deuda cargada a mano, pagos a cuenta, devoluciones.
  const diferencia = r2(saldo - pendienteGlobal)
  // Comprobantes abiertos de la OTRA empresa (hoy no hay ningún cliente así,
  // pero si aparece, que el total igual cierre y se vea por qué).
  const otraEmpresa = r2(pendienteGlobal - pendienteLista)

  const tramos = [0, 0, 0, 0]
  for (const v of lista) {
    const d = dias(v.created_at)
    tramos[d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3] += v.pendiente
  }

  // Pagos de los últimos 90 días. Un cobro repartido entre varios
  // comprobantes queda en varias filas (una por comprobante): se juntan las
  // del mismo minuto en un solo pago, como en el recibo.
  const pagosMap = new Map<string, { fecha: string; monto: number; concepto: string; aplicado: string[] }>()
  for (const m of movs || []) {
    if (m.empresa && m.empresa !== empresaKey) continue
    const c = m.concepto || ''
    if (c.startsWith('[ANULADO] ') || esAjusteEdicion(m)) continue
    const clave = m.created_at.slice(0, 16)
    const base = c.replace(/ \(aplicado a .*?\)$/, '').replace(/ — Sin comprobantes.*$/, '') || (m.tipo === 'nota_credito' ? 'Nota de crédito' : 'Pago')
    const aplicado = c.match(/\(aplicado a (.*?)\)$/)?.[1]
    const p = pagosMap.get(clave) || { fecha: m.created_at, monto: 0, concepto: base, aplicado: [] as string[] }
    p.monto += m.monto || 0
    if (aplicado && !p.aplicado.includes(aplicado)) p.aplicado.push(aplicado)
    pagosMap.set(clave, p)
  }
  const pagos = Array.from(pagosMap.values())

  const empresa = EMPRESAS_DATA[empresaKey]
  const clienteNombre = cliente.razon_social || `${cliente.nombre ?? ''} ${cliente.apellido ?? ''}`.trim() || 'Cliente'
  const hoyIso = new Date().toISOString()
  const hoy = fechaCorta(hoyIso)
  const hoyArchivo = new Date().toLocaleDateString('sv-SE', { timeZone: TZ })
  const debe = saldo > 0.01
  const aFavor = saldo < -0.01

  const filasPend = lista.map(v => {
    const d = dias(v.created_at)
    const cobrado = r2((v.total || 0) - v.pendiente)
    return `<tr>
      <td>${fechaCorta(v.created_at)}</td>
      <td>${esc(labelComprobante(v))}</td>
      <td class="c"><span class="dias ${d > 90 ? 'd4' : d > 60 ? 'd3' : d > 30 ? 'd2' : 'd1'}">${d} d</span></td>
      <td class="n ocultable">${moneda(v.total)}</td>
      <td class="n muted ocultable">${cobrado > 0.01 ? moneda(cobrado) : '—'}</td>
      <td class="n fuerte">${moneda(v.pendiente)}</td>
    </tr>`
  }).join('')
  const filaOtra = Math.abs(otraEmpresa) > 0.01
    ? `<tr><td></td><td colspan="2">Comprobantes de ${esc(EMPRESAS_DATA[empresaKey === 'aroma' ? 'lavid' : 'aroma'].nombre)}</td><td class="ocultable"></td><td class="ocultable"></td><td class="n fuerte">${moneda(otraEmpresa)}</td></tr>` : ''
  const filaDif = Math.abs(diferencia) > 0.01
    ? `<tr><td></td><td colspan="2">${diferencia > 0 ? 'Saldo anterior / deudas sin comprobante' : 'Pagos a cuenta y créditos a favor'}</td><td class="ocultable"></td><td class="ocultable"></td><td class="n fuerte">${diferencia > 0 ? '' : '−'}${moneda(Math.abs(diferencia))}</td></tr>` : ''

  const filasPagos = pagos.map(p => `<tr>
      <td>${fechaCorta(p.fecha)}</td>
      <td>${esc(p.concepto)}${p.aplicado.length ? `<div class="sub">Aplicado a ${esc(p.aplicado.join(', '))}</div>` : ''}</td>
      <td class="n verde">${moneda(p.monto)}</td>
    </tr>`).join('')

  // Texto para WhatsApp: saldo y hasta 12 comprobantes.
  const lineas = lista.slice(0, 12).map(v => `• ${labelComprobante(v)} del ${fechaCorta(v.created_at)}: ${moneda(v.pendiente)}`)
  if (lista.length > 12) lineas.push(`• y ${lista.length - 12} comprobantes más`)
  const textoWa = debe
    ? `Hola ${clienteNombre}, te pasamos el resumen de tu cuenta en ${empresa.nombre} al ${hoy}.\n\nSaldo pendiente: ${moneda(saldo)}${lineas.length ? `\n\nComprobantes sin pagar:\n${lineas.join('\n')}` : ''}${Math.abs(diferencia) > 0.01 ? `\n• ${diferencia > 0 ? 'Saldo anterior' : 'Pagos a cuenta'}: ${diferencia > 0 ? '' : '−'}${moneda(Math.abs(diferencia))}` : ''}\n\nCualquier duda nos avisás. ¡Gracias!`
    : `Hola ${clienteNombre}, te confirmamos que al ${hoy} tu cuenta en ${empresa.nombre} ${aFavor ? `tiene un saldo a favor de ${moneda(-saldo)}` : 'no tiene saldo pendiente'}. ¡Gracias!`
  // Si la ficha no tiene celular, sirve el que el cliente dejó en el portal.
  const telPortal = (cliente.portal_datos as { telefono?: string } | null)?.telefono
  const cel = celularWa(cliente.telefono) || celularWa(telPortal)
  const wa = cel ? `https://wa.me/${cel}?text=${encodeURIComponent(textoWa)}` : null
  const motivoSinWa = !cliente.telefono && !telPortal
    ? 'Sin celular cargado: para mandarlo por WhatsApp, cargalo en la ficha del cliente'
    : 'El teléfono cargado no es un celular con característica (ej. 223 499-4486): corregilo en la ficha para poder mandarlo por WhatsApp'

  const tituloArchivo = `Resumen de cuenta ${hoyArchivo} - ${clienteNombre}`

  const doc = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(tituloArchivo)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    @page { size: A4 portrait; margin: 14mm 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #1A1210; background: #F5F1EC; margin: 0; font-size: 13px; line-height: 1.45; }
    .page { max-width: 760px; margin: 0 auto; background: #fff; padding: 28px 32px 32px; }
    .toolbar { position: sticky; top: 0; z-index: 10; display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; max-width: 760px; margin: 0 auto; padding: 12px 0; background: #F5F1EC; }
    .toolbar button, .toolbar a { min-height: 44px; padding: 10px 18px; border-radius: 8px; border: none; cursor: pointer; font-size: 14px; font-family: inherit; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .btn-print { background: #800000; color: #fff; }
    .btn-wa { background: #1E9E4F; color: #fff; }
    .btn-close { background: #fff; border: 1px solid #DDD0C0 !important; color: #6B5D55; }
    .btn-ayuda { background: #fff; border: 1px solid #DDD0C0 !important; color: #800000; width: 44px; justify-content: center; padding: 0 !important; font-size: 16px !important; }
    .ayuda { display: none; max-width: 760px; margin: 0 auto 12px; background: #FBF3E7; border: 1px solid #E0C89A; border-radius: 8px; padding: 12px 16px; font-size: 13px; color: #4A3A2A; }
    .ayuda.abierta { display: block; }
    .ayuda p { margin: 0 0 6px; } .ayuda p:last-child { margin: 0; }
    .sin-tel { font-size: 12px; color: #6B5D55; }

    .header { display: flex; align-items: center; gap: 14px; border-bottom: 2px solid #800000; padding-bottom: 14px; margin-bottom: 18px; }
    .header-logo { height: 48px; max-width: 90px; object-fit: contain; }
    .empresa-nombre { font-size: 17px; font-weight: 700; color: #800000; }
    .empresa-sub { font-size: 10.5px; color: #6B5D55; }
    .header-der { margin-left: auto; text-align: right; }
    .titulo { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em; color: #800000; }
    .fecha { font-size: 12px; color: #6B5D55; }

    .cliente { display: flex; justify-content: space-between; gap: 20px; margin-bottom: 18px; }
    .cliente .nombre { font-size: 16px; font-weight: 700; }
    .cliente .datos { font-size: 11.5px; color: #6B5D55; }
    .saldo { text-align: right; border: 1px solid #E0C89A; border-left: 4px solid #A07010; background: #FBF3E7; border-radius: 6px; padding: 10px 16px; min-width: 210px; }
    .saldo.ok { border-color: #B9DCC6; border-left-color: #2D7A4F; background: #EEF7F1; }
    .saldo .lbl { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #A07010; }
    .saldo.ok .lbl { color: #2D7A4F; }
    .saldo .val { font-size: 24px; font-weight: 700; color: #1A1210; }

    .tramos { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 18px; }
    .tramo { border: 1px solid #DDD0C0; border-radius: 6px; padding: 8px 10px; }
    .tramo .lbl { font-size: 10px; color: #6B5D55; text-transform: uppercase; letter-spacing: .06em; }
    .tramo .val { font-size: 14px; font-weight: 700; }

    h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #800000; margin: 18px 0 6px; }
    table { width: 100%; border-collapse: collapse; }
    th { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: #8A7068; text-align: left; padding: 6px 8px; border-bottom: 1px solid #DDD0C0; background: #FAF7F3; }
    td { padding: 7px 8px; border-bottom: 1px solid #F0EBE5; font-size: 12.5px; vertical-align: top; }
    th.n, td.n { text-align: right; white-space: nowrap; } th.c, td.c { text-align: center; }
    tfoot td { border-top: 2px solid #1A1210; border-bottom: none; font-weight: 700; font-size: 13.5px; }
    .muted { color: #8A7068; } .fuerte { font-weight: 700; } .verde { color: #2D7A4F; font-weight: 700; }
    .sub { font-size: 11px; color: #8A7068; }
    .dias { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 10px; }
    .d1 { background: #EEF7F1; color: #2D7A4F; } .d2 { background: #FBF3E7; color: #A07010; } .d3 { background: #FCEBDC; color: #B45A10; } .d4 { background: #FBEAEA; color: #C03030; }
    .vacio { padding: 14px; text-align: center; color: #6B5D55; border: 1px dashed #DDD0C0; border-radius: 6px; }
    .footer { margin-top: 26px; text-align: center; font-size: 10px; color: #A89888; }

    @media (max-width: 600px) {
      .page { padding: 18px 14px; }
      .cliente { flex-direction: column; } .saldo { text-align: left; }
      .tramos { grid-template-columns: repeat(2, 1fr); }
      .ocultable { display: none; }
      th, td { padding: 7px 5px; } td { overflow-wrap: anywhere; } td.n, td:first-child { overflow-wrap: normal; white-space: nowrap; }
      .header { flex-wrap: wrap; } .header-der { margin-left: 0; text-align: left; width: 100%; }
    }
    @media print {
      body { background: #fff; }
      .toolbar, .ayuda { display: none !important; }
      .page { padding: 0; max-width: none; }
      tr { page-break-inside: avoid; }
    }
  </style>
</head>
<body>

<div class="toolbar">
  <button class="btn-ayuda" type="button" aria-expanded="false" aria-controls="ayuda" title="¿Qué es esto?" onclick="var a=document.getElementById('ayuda');var x=a.classList.toggle('abierta');this.setAttribute('aria-expanded',x)">?</button>
  <button class="btn-print" onclick="window.print()">Imprimir / Guardar PDF</button>
  ${wa ? `<a class="btn-wa" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">Mandar por WhatsApp</a>` : `<span class="sin-tel">${motivoSinWa}</span>`}
  <button class="btn-close" onclick="window.close()">Cerrar</button>
</div>
<div class="ayuda" id="ayuda" role="region">
  <p><b>Qué es:</b> el estado de cuenta del cliente para darle en papel, en PDF o por WhatsApp. Muestra cada comprobante que todavía no pagó, cuántos días tiene, y los pagos que le registramos en los últimos ${DIAS_PAGOS} días.</p>
  <p><b>El total</b> es el mismo saldo de la ficha y del último recibo. Si aparece un renglón de «saldo anterior» o «pagos a cuenta», es plata que no está atada a un comprobante (una deuda cargada a mano, un pago adelantado).</p>
  <p><b>Ojo:</b> si un número no te cierra, revisalo en la ficha del cliente antes de mandarlo.</p>
</div>

<div class="page">
  <div class="header">
    <img class="header-logo" src="${empresa.logoPath}" alt="${esc(empresa.nombre)}">
    <div>
      <div class="empresa-nombre">${esc(empresa.nombre)}</div>
      <div class="empresa-sub">${esc(empresa.domicilio)}${empresa.telefono ? ` · Tel: ${esc(empresa.telefono)}` : ''} · CUIT ${esc(empresa.cuit)}</div>
    </div>
    <div class="header-der">
      <div class="titulo">Resumen de cuenta</div>
      <div class="fecha">al ${hoy}</div>
    </div>
  </div>

  <div class="cliente">
    <div>
      <div class="nombre">${esc(clienteNombre)}</div>
      <div class="datos">
        ${cliente.cuit ? `CUIT ${esc(cliente.cuit)}<br>` : ''}
        ${cliente.direccion ? `${esc(cliente.direccion)}<br>` : ''}
        ${cliente.telefono ? `Tel: ${esc(cliente.telefono)}` : ''}
      </div>
    </div>
    <div class="saldo ${debe ? '' : 'ok'}">
      <div class="lbl">${debe ? 'Saldo a pagar' : aFavor ? 'Saldo a favor' : 'Cuenta al día'}</div>
      <div class="val">${moneda(Math.abs(saldo))}</div>
    </div>
  </div>

  ${lista.length ? `<div class="tramos">
    <div class="tramo"><div class="lbl">Hasta 30 días</div><div class="val">${moneda(tramos[0])}</div></div>
    <div class="tramo"><div class="lbl">31 a 60 días</div><div class="val">${moneda(tramos[1])}</div></div>
    <div class="tramo"><div class="lbl">61 a 90 días</div><div class="val">${moneda(tramos[2])}</div></div>
    <div class="tramo"><div class="lbl">Más de 90 días</div><div class="val">${moneda(tramos[3])}</div></div>
  </div>` : ''}

  <h3>Comprobantes sin pagar</h3>
  ${lista.length || filaDif || filaOtra ? `<table>
    <thead><tr><th>Fecha</th><th>Comprobante</th><th class="c">Antigüedad</th><th class="n ocultable">Total</th><th class="n ocultable">Pagado</th><th class="n">Debe</th></tr></thead>
    <tbody>${filasPend}${filaOtra}${filaDif}</tbody>
    <tfoot><tr><td colspan="3">${aFavor ? 'Saldo a favor' : 'Total a pagar'}</td><td class="ocultable"></td><td class="ocultable"></td><td class="n">${moneda(Math.abs(saldo))}</td></tr></tfoot>
  </table>` : `<div class="vacio">No hay comprobantes pendientes de pago.</div>`}

  <h3>Pagos de los últimos ${DIAS_PAGOS} días</h3>
  ${pagos.length ? `<table>
    <thead><tr><th>Fecha</th><th>Concepto</th><th class="n">Monto</th></tr></thead>
    <tbody>${filasPagos}</tbody>
  </table>` : `<div class="vacio">No hay pagos registrados en los últimos ${DIAS_PAGOS} días.</div>`}

  <div class="footer">${esc(empresa.nombre)} · ${esc(empresa.domicilio)} · CUIT ${esc(empresa.cuit)} · Emitido el ${hoy}</div>
</div>

</body>
</html>`

  return html(doc)
}
