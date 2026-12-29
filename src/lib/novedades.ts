// Novedades del sistema: cada mejora que se sube y que cambia algo que la
// gente ve o usa se anota acá, con qué cambió y POR QUÉ. Aparecen solas en
// un recuadro la primera vez que alguien entra después de la actualización
// (ver @/components/Novedades) y quedan siempre a mano en el menú.
//
// Reglas para sumar una:
// - La más nueva va ARRIBA.
// - `id` único y que no cambie nunca (fecha + palabra): es lo que se guarda
//   como "ya leída" en cada dispositivo.
// - Texto en criollo, corto, pensado para alguien que no estuvo cuando se hizo.
// - `ruta` lleva a la pantalla donde se ve el cambio.

export interface Novedad {
  id: string
  fecha: string // AAAA-MM-DD
  titulo: string
  que: string
  porque: string
  ruta?: string
  rutaTexto?: string
}

export const NOVEDADES: Novedad[] = [
  {
    id: '2026-12-29-resumen-cuenta',
    fecha: '2026-12-29',
    titulo: 'Resumen de cuenta para darle al cliente',
    que: 'Nuevo botón «Imprimir resumen» en la ficha del cliente (pestaña Cuenta corriente) y en Clientes, y «Resumen» en cada fila de Cobranzas. Muestra los comprobantes sin pagar con sus días, el total a pagar y los pagos de los últimos 90 días. Se imprime, se guarda en PDF o se manda por WhatsApp.',
    porque: 'No había forma de pasarle al cliente su estado de cuenta: había que armarlo a mano.',
    ruta: '/aging',
    rutaTexto: 'Ir a Cobranzas',
  },
  {
    id: '2026-12-29-novedades',
    fecha: '2026-12-29',
    titulo: 'Este cartel de novedades',
    que: 'Cada vez que se suba una mejora, va a aparecer acá lo que cambió y por qué. Lo podés volver a abrir cuando quieras desde «Novedades», en el menú de la izquierda (en el celular, en «Más»).',
    porque: 'Se venían haciendo mejoras que solo conocía quien las pedía. Así todos se enteran.',
  },
  {
    id: '2026-12-02-regalos',
    fecha: '2026-12-02',
    titulo: 'Regalos empresariales',
    que: 'Sección nueva para las cajas de fin de año: categorías A, B, C y D, cuántas cajas lleva cada cliente, cajas con composición propia, checklist de armado y cuánto stock hace falta. Al confirmar descuenta el stock, y el remito se genera en Ventas sin descontarlo de nuevo.',
    porque: 'Las cajas se armaban en planillas sueltas y el stock no cerraba después de las fiestas.',
    ruta: '/regalos',
    rutaTexto: 'Ir a Regalos empresariales',
  },
  {
    id: '2026-11-28-compras',
    fecha: '2026-11-28',
    titulo: 'Compras: la mercadería ya no se suma dos veces',
    que: 'Al cargar la factura de un proveedor, el sistema pregunta si la mercadería ya llegó. Marcar «recibido» después no vuelve a sumar el stock.',
    porque: 'Había productos que quedaban con el doble de stock del real por cargar la factura y la recepción por separado.',
    ruta: '/compras',
    rutaTexto: 'Ir a Compras',
  },
  {
    id: '2026-11-21-cta-cte',
    fecha: '2026-11-21',
    titulo: 'Cuenta corriente más clara',
    que: 'Corregir el total de una venta ya no aparece como «pago parcial». El saldo acumulado va en orden, los movimientos anulados no restan y en los comprobantes del cliente se ve cuánto se cobró y cuánto falta.',
    porque: 'Aparecían facturas «cobradas en parte» sin que nadie hubiera cobrado, y saldos que no cerraban.',
    ruta: '/clientes',
    rutaTexto: 'Ir a Clientes',
  },
  {
    id: '2026-11-10-ventas-stock',
    fecha: '2026-11-10',
    titulo: 'Corregir una venta ajusta el stock solo',
    que: 'Si editás los renglones de una venta o anulás un presupuesto, el stock se corrige automáticamente. El historial de ventas de un producto ahora busca en las dos empresas.',
    porque: 'Al corregir una venta el stock quedaba mal y había que ajustarlo a mano.',
    ruta: '/ventas',
    rutaTexto: 'Ir a Ventas',
  },
]

// Hasta cuántos días atrás una novedad todavía aparece sola. Las más viejas
// quedan en el historial del menú, pero no saltan.
export const DIAS_AVISO = 45
export const CLAVE_VISTAS = 'gv_novedades_vistas'
export const EVENTO_ABRIR = 'novedades-abrir'
export const EVENTO_CAMBIO = 'novedades-cambio'

export function leerVistas(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(CLAVE_VISTAS) || '[]')) } catch { return new Set() }
}

export function pendientes(vistas: Set<string>): Novedad[] {
  const limite = new Date(Date.now() - DIAS_AVISO * 86400000).toISOString().slice(0, 10)
  return NOVEDADES.filter(n => !vistas.has(n.id) && n.fecha >= limite)
}

export function marcarVistas(ids: string[]) {
  const v = leerVistas()
  ids.forEach(id => v.add(id))
  localStorage.setItem(CLAVE_VISTAS, JSON.stringify(Array.from(v)))
  window.dispatchEvent(new Event(EVENTO_CAMBIO))
}
