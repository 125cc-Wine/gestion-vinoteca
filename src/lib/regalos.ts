import 'server-only'
import { supabase } from '@/lib/supabase'

// Regalos empresariales (pantalla /regalos, tablas en
// sql/2026-12-regalos-empresariales.sql).
//
// Stock: cada fila de regalos_clientes guarda en `descontado` cuánto stock
// tiene tomado HOY (en unidades de stock, ya multiplicado por caja6/caja12).
// `reconciliarCliente` calcula lo que debería tener tomado según sus líneas y
// su estado, y aplica solo la diferencia. Así cualquier edición (cantidades,
// composición de la categoría, composición propia del cliente, pasar a
// borrador, borrar) deja el stock bien sin descontar dos veces.
// Si no alcanza el stock, toma lo que hay y el resto queda como faltante: se
// completa solo en el próximo guardado, cuando entre mercadería.

export interface RegaloItem { producto_id: string; nombre?: string; cantidad: number }
export interface RegaloCategoria {
  id: string; empresa: string; temporada: number; codigo: string
  nombre?: string | null; precio?: number | null; items: RegaloItem[]; orden?: number | null
}
export interface RegaloLinea { categoria_id: string; cantidad: number; items?: RegaloItem[] | null; precio?: number | null }
export interface RegaloCliente {
  id: string; empresa: string; temporada: number; cliente_id: string | null; cliente_nombre: string
  lineas: RegaloLinea[]; descontado: Record<string, number>
  estado: 'borrador' | 'confirmado' | 'entregado'; notas?: string | null
}

export function factorUnidad(unidad?: string | null) {
  return unidad === 'caja12' ? 12 : unidad === 'caja6' ? 6 : unidad === 'caja4' ? 4 : 1
}

// Unidades de cada producto que necesita el cliente (en unidades del
// producto, sin factor de caja).
export function necesidadCliente(c: Pick<RegaloCliente, 'lineas'>, cats: Map<string, RegaloCategoria>) {
  const nec = new Map<string, number>()
  for (const l of c.lineas || []) {
    const cant = Number(l.cantidad) || 0
    if (cant <= 0) continue
    const items = l.items && l.items.length ? l.items : cats.get(l.categoria_id)?.items || []
    for (const it of items) {
      if (!it.producto_id) continue
      nec.set(it.producto_id, (nec.get(it.producto_id) || 0) + cant * (Number(it.cantidad) || 0))
    }
  }
  return nec
}

export async function categoriasDe(empresa: string, temporada: number) {
  const { data } = await supabase.from('regalos_categorias').select('*').eq('empresa', empresa).eq('temporada', temporada)
  return new Map(((data || []) as RegaloCategoria[]).map(c => [c.id, c]))
}

export async function reconciliarCliente(c: RegaloCliente, cats: Map<string, RegaloCategoria>, forzarBorrador = false) {
  const objetivoProd = forzarBorrador || c.estado === 'borrador' ? new Map<string, number>() : necesidadCliente(c, cats)
  const descontado: Record<string, number> = { ...(c.descontado || {}) }
  const ids = Array.from(new Set([...Array.from(objetivoProd.keys()), ...Object.keys(descontado)]))
  if (!ids.length) return descontado

  const { data: prods } = await supabase.from('productos').select('id, nombre, empresa, stock, unidad_medida').in('id', ids)
  const porId = new Map((prods || []).map(p => [p.id as string, p]))

  for (const id of ids) {
    const prod = porId.get(id)
    const ya = descontado[id] || 0
    if (!prod) { if (!objetivoProd.has(id)) delete descontado[id]; continue }
    const objetivo = (objetivoProd.get(id) || 0) * factorUnidad(prod.unidad_medida)
    const diff = objetivo - ya
    if (diff === 0) continue
    const stock = prod.stock || 0
    // diff > 0: sacar del depósito (hasta lo que haya); diff < 0: devolver.
    const delta = diff > 0 ? -Math.min(diff, stock) : -diff
    if (delta !== 0) {
      const nuevoStock = stock + delta
      // El trigger de gemelos copia el stock a la fila de la otra empresa.
      await supabase.from('productos').update({ stock: nuevoStock }).eq('id', id)
      await supabase.from('movimientos_stock').insert([{
        empresa: prod.empresa, producto_id: id,
        nombre: `${prod.nombre} — Regalos ${c.temporada}: ${c.cliente_nombre}`,
        delta, nuevo_stock: nuevoStock, modo: 'agregar',
      }])
    }
    const nuevo = ya - delta
    if (nuevo > 0) descontado[id] = nuevo
    else delete descontado[id]
  }
  await supabase.from('regalos_clientes').update({ descontado, updated_at: new Date().toISOString() }).eq('id', c.id)
  return descontado
}
