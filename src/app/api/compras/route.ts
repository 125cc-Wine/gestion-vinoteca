export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { conSyncStockWeb } from '@/lib/woo-stock-cola'

export async function GET(req: NextRequest) {
  const empresa = req.nextUrl.searchParams.get('empresa')
  if (!empresa) return NextResponse.json({ error: 'empresa requerida' }, { status: 400 })

  const proveedorId = req.nextUrl.searchParams.get('proveedor_id')

  let q = supabase.from('compras').select('*').eq('empresa', empresa).order('created_at', { ascending: false })
  if (proveedorId) q = q.eq('proveedor_id', proveedorId)

  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

async function postHandler(req: NextRequest) {
  const body = await req.json()
  const { empresa, proveedor_id, proveedor_nombre, items, notas, fecha_esperada,
    deuda_directa, concepto, nro_factura, fecha_factura, condicion_pago,
    fecha_vencimiento, estado_pago, monto_pagado, total_manual,
    monto_iva, monto_perc_iva } = body

  if (!empresa || !proveedor_nombre) {
    return NextResponse.json({ error: 'faltan campos' }, { status: 400 })
  }

  if (deuda_directa) {
    // Deuda directa: número DEU-, estado recibido, factura ya cargada
    const { count } = await supabase
      .from('compras').select('*', { count: 'exact', head: true })
      .eq('empresa', empresa).like('numero', 'DEU-%')
    const numero = `DEU-${String((count || 0) + 1).padStart(5, '0')}`
    const deudaTotal = total_manual > 0 ? total_manual : (items ?? []).reduce((a: number, i: { subtotal: number }) => a + (i.subtotal || 0), 0)
    const insertBase = {
      empresa, numero, proveedor_id: proveedor_id || null, proveedor_nombre,
      items: items ?? [], total: deudaTotal, notas: notas || '',
      fecha_esperada: null, estado: 'recibido',
      nro_factura: nro_factura || null, fecha_factura: fecha_factura || null,
      condicion_pago: condicion_pago || 'contado',
      fecha_vencimiento: fecha_vencimiento || null,
      estado_pago: estado_pago || 'pendiente',
      monto_pagado: monto_pagado || null,
    }
    // undefined -> no viene del formulario nuevo (llamador viejo) => NULL
    // ("no se sabe"), distinto de 0 ("se cargó y no tenía IVA") — ver
    // sql/2026-09-compras-iva.sql.
    let { data, error } = await supabase.from('compras').insert([{
      ...insertBase, monto_iva: monto_iva ?? null, monto_perc_iva: monto_perc_iva ?? null,
    }]).select().single()
    // Si todavía no se corrió esa migración, las columnas no existen — reintentar
    // sin ellas para no romper "Cargar deuda" mientras tanto (el IVA de esta
    // compra puntual se pierde, pero no la carga entera).
    if (error?.message?.includes('monto_iva') || error?.message?.includes('monto_perc_iva')) {
      ;({ data, error } = await supabase.from('compras').insert([insertBase]).select().single())
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    // Actualizar stock igual que al recibir una OC
    for (const item of (items ?? []) as { producto_id?: string; nombre: string; cantidad: number }[]) {
      if (!item.producto_id) continue
      const { data: prod } = await supabase.from('productos').select('id, stock, nombre, empresa').eq('id', item.producto_id).single()
      if (!prod) continue
      const nuevoStock = (prod.stock || 0) + item.cantidad
      await supabase.from('productos').update({ stock: nuevoStock }).eq('id', prod.id)
      await supabase.from('movimientos_stock').insert([{
        empresa: prod.empresa, producto_id: prod.id,
        nombre: `${prod.nombre} — Compra ${numero}`, delta: item.cantidad,
        nuevo_stock: nuevoStock, modo: 'agregar',
      }])
      const otra = prod.empresa === 'aroma' ? 'lavid' : 'aroma'
      const { data: contra } = await supabase.from('productos').select('id').eq('nombre', prod.nombre).eq('empresa', otra).single()
      if (contra) await supabase.from('productos').update({ stock: nuevoStock }).eq('id', contra.id)
    }
    return NextResponse.json(data)
  }

  if (!items?.length) {
    return NextResponse.json({ error: 'faltan campos' }, { status: 400 })
  }

  const { count } = await supabase
    .from('compras').select('*', { count: 'exact', head: true })
    .eq('empresa', empresa).not('numero', 'like', 'DEU-%')

  const numero = `OC-${String((count || 0) + 1).padStart(5, '0')}`
  const total = items.reduce((a: number, i: { subtotal: number }) => a + (i.subtotal || 0), 0)

  const { data, error } = await supabase.from('compras').insert([{
    empresa, numero, proveedor_id: proveedor_id || null, proveedor_nombre,
    items, total, notas: notas || '', fecha_esperada: fecha_esperada || null,
    estado: 'pendiente',
  }]).select().single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

async function putHandler(req: NextRequest) {
  const body = await req.json()
  const { id, estado, items: itemsRecibidos, medio_pago, ...rest } = body

  if (!id) return NextResponse.json({ error: 'id requerido' }, { status: 400 })

  // "Registrar pago" es la única llamada a este PUT que manda medio_pago —
  // el resto (avanzar estado, cargar factura) no lo toca. Antes de esto, un
  // pago a proveedor solo actualizaba el estado de la compra: no quedaba
  // ningún rastro en movimientos_caja, así que la plata que salía de la caja
  // física para pagarle a un proveedor era invisible en el arqueo diario.
  // Marcar "recibido" suma stock, así que solo puede pasar UNA vez por compra.
  // Antes no se miraba el estado previo: un doble clic (OC-00001, 19/9) sumó
  // la mercadería dos veces. El cambio de estado se hace con un update
  // condicionado (estado distinto de 'recibido'), que es atómico en la base:
  // si dos pedidos llegan juntos, solo uno encuentra la fila y suma el stock.
  if (estado === 'recibido') {
    const { data: marcada, error: errMarca } = await supabase
      .from('compras').update({ estado: 'recibido' })
      .eq('id', id).neq('estado', 'recibido')
      .select('id')
    if (errMarca) return NextResponse.json({ error: errMarca.message }, { status: 500 })
    if (!marcada?.length) {
      return NextResponse.json({ error: 'Esta compra ya estaba recibida: el stock no se volvió a sumar.' }, { status: 409 })
    }
  }

  let previoMontoPagado = 0
  let compraPrevia: { empresa?: string; numero?: string; proveedor_nombre?: string; monto_pagado?: number } | null = null
  if (medio_pago) {
    const { data: prev } = await supabase
      .from('compras').select('empresa, numero, proveedor_nombre, monto_pagado').eq('id', id).single()
    compraPrevia = prev
    previoMontoPagado = prev?.monto_pagado || 0
  }

  let { data, error } = await supabase
    .from('compras').update({ estado, items: itemsRecibidos, ...rest, ...(medio_pago ? { medio_pago } : {}) }).eq('id', id).select().single()

  // Igual que en POST: si todavía no se corrió sql/2026-09-compras-iva.sql,
  // monto_iva/monto_perc_iva (si vienen en `rest`, ej. al editar desde el
  // formulario de deuda/factura) rompen el update entero — reintentar sin
  // esos dos campos para no bloquear ediciones normales mientras tanto.
  if (error?.message?.includes('monto_iva') || error?.message?.includes('monto_perc_iva')) {
    const { monto_iva: _mi, monto_perc_iva: _mpi, ...restSinIva } = rest
    void _mi; void _mpi
    ;({ data, error } = await supabase
      .from('compras').update({ estado, items: itemsRecibidos, ...restSinIva, ...(medio_pago ? { medio_pago } : {}) }).eq('id', id).select().single())
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  if (medio_pago && compraPrevia) {
    const nuevoMontoPagado = rest.monto_pagado ?? 0
    const montoDePagoActual = parseFloat((nuevoMontoPagado - previoMontoPagado).toFixed(2))
    if (montoDePagoActual > 0.01) {
      await supabase.from('movimientos_caja').insert([{
        empresa: compraPrevia.empresa,
        tipo: 'egreso',
        concepto: `Pago a proveedor ${compraPrevia.proveedor_nombre || ''} — ${compraPrevia.numero}`,
        monto: montoDePagoActual,
        fecha: rest.fecha_pago || new Date().toISOString().split('T')[0],
        categoria: 'Compras - Pago',
        medio_pago,
        referencia_id: id,
      }])
    }
  }

  // Al marcar como recibido: incrementar stock de productos
  if (estado === 'recibido' && itemsRecibidos?.length) {
    for (const item of itemsRecibidos as { producto_id?: string; nombre: string; cantidad: number }[]) {
      if (!item.producto_id) continue
      const { data: prod } = await supabase
        .from('productos').select('id, stock, nombre, empresa').eq('id', item.producto_id).single()
      if (!prod) continue

      const nuevoStock = (prod.stock || 0) + item.cantidad
      await supabase.from('productos').update({ stock: nuevoStock }).eq('id', prod.id)
      await supabase.from('movimientos_stock').insert([{
        empresa: prod.empresa, producto_id: prod.id,
        nombre: `${prod.nombre} — Compra recibida`, delta: item.cantidad,
        nuevo_stock: nuevoStock, modo: 'agregar',
      }])

      // Sync contraparte
      const otra = prod.empresa === 'aroma' ? 'lavid' : 'aroma'
      const { data: contra } = await supabase
        .from('productos').select('id, stock').eq('nombre', prod.nombre).eq('empresa', otra).single()
      if (contra) {
        await supabase.from('productos').update({ stock: nuevoStock }).eq('id', contra.id)
      }
    }
  }

  return NextResponse.json(data)
}

// Inversa del incremento de stock que hace PUT al marcar "recibido" —
// eliminar o cancelar una compra ya recibida no revertía el stock, así que
// quedaba mercadería fantasma pegada al producto para siempre.
async function revertirStockItems(items: { producto_id?: string; nombre: string; cantidad: number }[]) {
  for (const item of items) {
    if (!item.producto_id) continue
    const { data: prod } = await supabase.from('productos').select('id, stock, nombre, empresa').eq('id', item.producto_id).single()
    if (!prod) continue
    const nuevoStock = Math.max(0, (prod.stock || 0) - item.cantidad)
    await supabase.from('productos').update({ stock: nuevoStock }).eq('id', prod.id)
    await supabase.from('movimientos_stock').insert([{
      empresa: prod.empresa, producto_id: prod.id,
      nombre: `${prod.nombre} — Compra cancelada/revertida`, delta: -item.cantidad,
      nuevo_stock: nuevoStock, modo: 'agregar',
    }])
    const otra = prod.empresa === 'aroma' ? 'lavid' : 'aroma'
    const { data: contra } = await supabase.from('productos').select('id').eq('nombre', prod.nombre).eq('empresa', otra).single()
    if (contra) await supabase.from('productos').update({ stock: nuevoStock }).eq('id', contra.id)
  }
}

async function deleteHandler(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id')
  const hard = req.nextUrl.searchParams.get('hard') === 'true'
  if (!id) return NextResponse.json({ error: 'id requerido' }, { status: 400 })

  const { data: compra } = await supabase.from('compras').select('estado, items').eq('id', id).single()
  if (compra?.estado === 'recibido' && Array.isArray(compra.items) && compra.items.length > 0) {
    await revertirStockItems(compra.items)
  }

  if (hard) {
    const { error } = await supabase.from('compras').delete().eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  } else {
    const { error } = await supabase.from('compras').update({ estado: 'cancelado' }).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

// Después de responder, manda a la web el stock de los productos que
// cambiaron (solo esos) — ver src/lib/woo-stock-cola.ts
export const POST = conSyncStockWeb(postHandler)
export const PUT = conSyncStockWeb(putHandler)
export const DELETE = conSyncStockWeb(deleteHandler)
