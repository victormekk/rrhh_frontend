<script setup>
import { reactive, ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePlanillasStore } from '../../stores/planillas'
import { useAuthStore } from '../../stores/auth'
import { useToast } from '../../composables/useToast'
import { useRefrescoAlVolver } from '../../composables/useRefrescoAlVolver'
import { sanitizarNombreArchivo, descargarBlob } from '../../utils/archivos'

const route   = useRoute()
const router  = useRouter()
const store   = usePlanillasStore()
const { error, success } = useToast()

const state = reactive({
  loading:  true,
  cerrando: false,
})

onMounted(async () => {
  await store.fetchPlanilla(route.params.id)
  state.loading = false
})

const esCerrada = computed(() => store.planilla?.estado === 'Cerrado')
// Se puede modificar si está abierta y el rol tiene permiso de editar planillas.
const authStore = useAuthStore()
const editable  = computed(() => !esCerrada.value && authStore.puede('planillas.editar'))

// Las columnas IHSS/ISR/Crefisa no aplican a planillas "Extras" (personal temporal sin esas
// retenciones fijas) — se ocultan para no dejar la grilla llena de columnas siempre en cero.
const mostrarColumnasFijos = computed(() => store.planilla?.tipo_planilla !== 'Extras')
const totalColumnas        = computed(() => mostrarColumnasFijos.value ? 17 : 14)

// ── Agrupación por departamento, con subtotal por grupo ──────────────────────
const CAMPOS_SUMABLES = [
  'dias_trabajados', 'salario_base', 'monto_horas_extras', 'otros_ingresos',
  'ihss', 'retencion_ahorro', 'isr', 'crefisa', 'transporte', 'radios',
  'i_vecinal', 'uniforme', 'garden', 'otras_deducciones',
  'deduccion_neta', 'salario_neto',
]

function sumarCampos(filas) {
  return CAMPOS_SUMABLES.reduce((acc, campo) => {
    acc[campo] = filas.reduce((sum, f) => sum + Number(f[campo] || 0), 0)
    return acc
  }, {})
}

const grupos = computed(() => {
  const detalles = store.planilla?.detalles ?? []
  const bloques  = []
  for (const d of detalles) {
    const actual = bloques[bloques.length - 1]
    if (!actual || actual.departamento !== d.departamento) {
      bloques.push({ departamento: d.departamento, filas: [d] })
    } else {
      actual.filas.push(d)
    }
  }
  return bloques.map(bloque => ({ ...bloque, subtotal: sumarCampos(bloque.filas) }))
})

const totales = computed(() => sumarCampos(store.planilla?.detalles ?? []))

// ── Edición directa en celda (números simples: días, IHSS, RAP, ISR, etc.) ───
// Lo que se está escribiendo se guarda aparte hasta salir de la celda: así, si mientras
// tanto llega la respuesta del guardado de otra fila y la tabla se vuelve a dibujar,
// la celda conserva lo escrito en vez de volver al valor guardado.
const borradores = reactive({})
const claveCelda = (detalle, campo) => `${detalle.id}:${campo}`

function valorCelda(detalle, campo, guardado = detalle[campo]) {
  const clave = claveCelda(detalle, campo)
  return clave in borradores ? borradores[clave] : guardado
}

function escribirCelda(detalle, campo, event) {
  borradores[claveCelda(detalle, campo)] = event.target.value
}

async function onBlurCampo(detalle, campo, event) {
  const clave = claveCelda(detalle, campo)
  const valor = Number(event.target.value)
  delete borradores[clave]
  if (Number.isNaN(valor)) {
    event.target.value = detalle[campo]
    return
  }
  if (valor === Number(detalle[campo])) return

  // Se muestra el resultado al instante (misma fórmula que el servidor) y se guarda en
  // segundo plano; la respuesta del servidor reemplaza la fila. Si falla, se revierte.
  const antes = { ...detalle }
  recalcularFila(detalle, campo, valor)
  try {
    await store.updateDetalle(route.params.id, detalle.id, { [campo]: valor }, { silent: true })
  } catch (e) {
    Object.assign(detalle, antes)
    event.target.value = antes[campo]
    error(e.response?.data?.message ?? 'No se pudo guardar el cambio.')
  }
}

const CAMPOS_DEDUCCION = [
  'ihss', 'retencion_ahorro', 'crefisa', 'isr', 'transporte',
  'radios', 'uniforme', 'garden', 'i_vecinal', 'otras_deducciones',
]

function recalcularFila(detalle, campo, valor) {
  detalle[campo] = valor
  const n = (c) => Number(detalle[c] || 0)
  detalle.salario_base   = Math.round(n('salario_diario') * n('dias_trabajados') * 100) / 100
  detalle.deduccion_neta = CAMPOS_DEDUCCION.reduce((s, c) => s + n(c), 0)
  detalle.salario_neto   = detalle.salario_base + n('otros_ingresos') + n('monto_horas_extras') - detalle.deduccion_neta
}

// Enter en "Días": guarda (dispara el @blur normal) y salta al mismo campo del siguiente empleado
function onEnterDias(detalle, event) {
  const detalles  = store.planilla?.detalles ?? []
  const idx       = detalles.findIndex(d => d.id === detalle.id)
  const siguiente = detalles[idx + 1]
  event.target.blur()
  if (!siguiente) return
  requestAnimationFrame(() => {
    const el = document.querySelector(`input[data-dias-id="${siguiente.id}"]`)
    if (el) {
      el.focus()
      el.select()
    }
  })
}

// ── Modal chico: Horas Extra ──────────────────────────────────────────────────
// Recargo opcional: sin marcar ninguno la hora extra se paga a diario ÷ 8; marcar uno desmarca los demás.
const RECARGOS_HORAS = [
  { valor: 25, etiqueta: 'Hora Diurna' },
  { valor: 50, etiqueta: 'Hora Nocturna' },
  { valor: 75, etiqueta: 'Hora Extra 75%' },
]
const modalHoras = reactive({ abierto: false, detalle: null, horas: 0, recargo: 0, guardando: false, error: '' })

function abrirModalHoras(detalle) {
  modalHoras.detalle   = detalle
  modalHoras.horas     = detalle.horas_extras
  modalHoras.recargo   = Number(detalle.recargo_horas_extras) || 0
  modalHoras.error     = ''
  modalHoras.abierto   = true
}

function marcarRecargo(valor) {
  modalHoras.recargo = modalHoras.recargo === valor ? 0 : valor
}

const montoHorasPreview = computed(() => {
  if (!modalHoras.detalle) return 0
  const horas = Number(modalHoras.horas) || 0
  return Number((modalHoras.detalle.salario_diario / 8 * horas * (1 + modalHoras.recargo / 100)).toFixed(2))
})

async function guardarModalHoras() {
  modalHoras.guardando = true
  modalHoras.error     = ''
  try {
    await store.updateDetalle(route.params.id, modalHoras.detalle.id, {
      horas_extras:         Number(modalHoras.horas) || 0,
      recargo_horas_extras: modalHoras.recargo,
    })
    modalHoras.abierto = false
  } catch (e) {
    modalHoras.error = e.response?.data?.message ?? 'Error al guardar.'
  } finally {
    modalHoras.guardando = false
  }
}

// ── Modal chico compartido: Otros Ingresos / Otras Deducciones ───────────────
// Cada uno puede tener varios conceptos (Bono, Evento, Retroactivo...): se
// arman como una tabla dentro del modal y se combinan en un solo monto +
// descripcion al guardar, porque el detalle de planilla solo tiene un campo
// de monto y uno de texto para esto.
const modalMonto = reactive({
  abierto: false, detalle: null, tipo: 'ingreso',
  items: [], seleccionado: null,
  concepto: '', monto: '',
  guardando: false, error: '',
})

// Se guarda como "Concepto: Monto, Concepto: Monto" (ver guardarModalMonto) para
// poder reconstruir la lista de conceptos al reabrir el modal. Si el texto no
// calza con ese formato (dato de antes de que esto fuera una lista, con texto
// libre), se muestra como un unico renglon para no perder lo que ya estaba
// guardado; el usuario puede borrarlo y agregar los conceptos separados si quiere.
const ITEM_REGEX = /^(.+): (-?\d+(?:\.\d+)?)$/

function itemsDesdeDetalle(descripcion, monto) {
  const m = Number(monto) || 0
  if (!descripcion && m === 0) return []
  if (!descripcion) return [{ concepto: '(sin descripción)', monto: m }]

  const segmentos = descripcion.split(', ')
  const items      = segmentos.map(s => s.match(ITEM_REGEX)).filter(Boolean)
    .map(match => ({ concepto: match[1], monto: Number(match[2]) }))

  return items.length === segmentos.length ? items : [{ concepto: descripcion, monto: m }]
}

function abrirModalIngreso(detalle) {
  modalMonto.detalle      = detalle
  modalMonto.tipo         = 'ingreso'
  modalMonto.items        = itemsDesdeDetalle(detalle.desc_ingresos, detalle.otros_ingresos)
  modalMonto.seleccionado = null
  modalMonto.concepto     = ''
  modalMonto.monto        = ''
  modalMonto.error        = ''
  modalMonto.abierto      = true
}

function abrirModalDeduccion(detalle) {
  modalMonto.detalle      = detalle
  modalMonto.tipo         = 'deduccion'
  modalMonto.items        = itemsDesdeDetalle(detalle.desc_otras_deducciones, detalle.otras_deducciones)
  modalMonto.seleccionado = null
  modalMonto.concepto     = ''
  modalMonto.monto        = ''
  modalMonto.error        = ''
  modalMonto.abierto      = true
}

const modalMontoTitulo = computed(() => modalMonto.tipo === 'ingreso' ? 'Otros Ingresos' : 'Otras Deducciones')

const modalMontoTotal = computed(() =>
  modalMonto.items.reduce((sum, it) => sum + Number(it.monto || 0), 0)
)

const puedeAgregarItem = computed(() =>
  modalMonto.concepto.trim() !== '' && Number(modalMonto.monto) > 0
)

// Agrega un concepto nuevo, o si hay uno seleccionado (clic en la tabla lo
// carga en el formulario para editar) actualiza ese en vez de crear otro.
function guardarItemModal() {
  if (!puedeAgregarItem.value) return
  // Sin comas ni dos puntos: son los separadores usados al combinar la lista
  // en un solo texto al guardar (ver guardarModalMonto/itemsDesdeDetalle).
  const concepto = modalMonto.concepto.trim().replace(/[,:]/g, '')
  const item     = { concepto, monto: Number(modalMonto.monto) }

  if (modalMonto.seleccionado !== null) {
    modalMonto.items[modalMonto.seleccionado] = item
  } else {
    modalMonto.items.push(item)
  }

  modalMonto.seleccionado = null
  modalMonto.concepto     = ''
  modalMonto.monto        = ''
  requestAnimationFrame(() => document.getElementById('modal-monto-concepto')?.focus())
}

// Clic en un renglon: lo carga en el formulario para editarlo (clic de nuevo
// sobre el mismo renglon cancela la edicion y limpia el formulario).
function seleccionarItemModal(idx) {
  if (modalMonto.seleccionado === idx) {
    modalMonto.seleccionado = null
    modalMonto.concepto     = ''
    modalMonto.monto        = ''
    return
  }
  modalMonto.seleccionado = idx
  modalMonto.concepto     = modalMonto.items[idx].concepto
  modalMonto.monto        = modalMonto.items[idx].monto
}

function eliminarItemModal() {
  if (modalMonto.seleccionado === null) return
  modalMonto.items.splice(modalMonto.seleccionado, 1)
  modalMonto.seleccionado = null
  modalMonto.concepto     = ''
  modalMonto.monto        = ''
}

async function guardarModalMonto() {
  modalMonto.guardando = true
  modalMonto.error     = ''
  const total       = modalMontoTotal.value
  const descripcion = modalMonto.items.map(it => `${it.concepto}: ${it.monto}`).join(', ') || null
  const payload = modalMonto.tipo === 'ingreso'
    ? { otros_ingresos: total, desc_ingresos: descripcion }
    : { otras_deducciones: total, desc_otras_deducciones: descripcion }
  try {
    await store.updateDetalle(route.params.id, modalMonto.detalle.id, payload)
    modalMonto.abierto = false
  } catch (e) {
    modalMonto.error = e.response?.data?.message ?? 'Error al guardar.'
  } finally {
    modalMonto.guardando = false
  }
}

// ── Actualizar marcas ─────────────────────────────────────────────────────────
// Recalcula los días desde las marcas del reloj: primero muestra los cambios y luego los aplica.
const marcas = reactive({ abierto: false, desde: '', hasta: '', revisando: false, aplicando: false, resultado: null, error: '' })

function abrirActualizarMarcas() {
  // Período sugerido: la quincena de la fecha de la planilla.
  const [y, m, d] = String(store.planilla.fecha_generada).slice(0, 10).split('-').map(Number)
  const mm = String(m).padStart(2, '0')
  marcas.desde = `${y}-${mm}-${d <= 15 ? '01' : '16'}`
  marcas.hasta = d <= 15 ? `${y}-${mm}-15` : `${y}-${mm}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
  marcas.resultado = null
  marcas.error = ''
  marcas.abierto = true
  revisarMarcas()
}

function cerrarActualizarMarcas() {
  if (!marcas.aplicando) marcas.abierto = false
}

async function revisarMarcas() {
  marcas.resultado = null
  marcas.error = ''
  if (!marcas.desde || !marcas.hasta || marcas.hasta < marcas.desde) return
  marcas.revisando = true
  try {
    marcas.resultado = await store.actualizarMarcas(route.params.id, { desde: marcas.desde, hasta: marcas.hasta, simular: true })
  } catch (e) {
    marcas.error = e.response?.data?.message ?? 'No se pudieron revisar las marcas.'
  } finally {
    marcas.revisando = false
  }
}

async function aplicarMarcas() {
  marcas.aplicando = true
  try {
    const r = await store.actualizarMarcas(route.params.id, { desde: marcas.desde, hasta: marcas.hasta })
    await store.fetchPlanilla(route.params.id)
    marcas.abierto = false
    success(`Días actualizados en ${r.cambios.length} empleado(s).`)
  } catch (e) {
    marcas.error = e.response?.data?.message ?? 'No se pudieron actualizar los días.'
  } finally {
    marcas.aplicando = false
  }
}

// ── Acciones generales ────────────────────────────────────────────────────────
const showConfirmCerrar = ref(false)

// Al volver a la pestaña se traen los datos de nuevo (préstamos cancelados, empleados
// dados de baja o agregados desde otra pantalla), salvo con un modal abierto o una
// celda a medio escribir.
useRefrescoAlVolver(() => store.fetchPlanilla(route.params.id), {
  ocupado: () => modalHoras.abierto || modalMonto.abierto || marcas.abierto || showConfirmCerrar.value
    || state.cerrando || Object.keys(borradores).length > 0,
})

function abrirConfirmCerrar() {
  showConfirmCerrar.value = true
}

function cancelarCerrar() {
  showConfirmCerrar.value = false
}

async function cerrar() {
  state.cerrando = true
  try {
    await store.cerrarPlanilla(route.params.id)
    showConfirmCerrar.value = false
  } catch {
    error('Ocurrió un error. Intenta de nuevo.')
  } finally {
    state.cerrando = false
  }
}

function exportarPdf() {
  const token = localStorage.getItem('token')
  const url   = `${import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'}/planillas/${route.params.id}/pdf`
  const nombre = sanitizarNombreArchivo(store.planilla?.nombre_planilla ?? String(route.params.id))
  fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => r.blob())
    .then(blob => descargarBlob(blob, `${nombre}.pdf`))
}

function exportarExcel() {
  const token = localStorage.getItem('token')
  const url   = `${import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'}/planillas/${route.params.id}/excel`
  const nombre = sanitizarNombreArchivo(store.planilla?.nombre_planilla ?? String(route.params.id))
  fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => r.blob())
    .then(blob => descargarBlob(blob, `${nombre}.xlsx`))
}

// Excel simple para el archivo de pago: solo Empleado y Salario Neto, orden
// alfabetico, sin agrupar por departamento (todos los empleados de la planilla).
function exportarPago() {
  const token  = localStorage.getItem('token')
  const url    = `${import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'}/planillas/${route.params.id}/pago/excel`
  const nombre = sanitizarNombreArchivo(store.planilla?.nombre_planilla ?? String(route.params.id))
  fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => r.blob())
    .then(blob => descargarBlob(blob, `Pago (${nombre}).xlsx`))
}

// Bancos = empleados con cuenta bancaria registrada (transferencia); Cheques = sin cuenta.
function exportarPagoPorMetodo(metodo, formato) {
  const token  = localStorage.getItem('token')
  const url    = `${import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'}/planillas/${route.params.id}/${metodo}/${formato}`
  const nombre = sanitizarNombreArchivo(store.planilla?.nombre_planilla ?? String(route.params.id))
  const sufijo = metodo === 'bancos' ? 'Bancos' : 'Cheques'
  const ext    = formato === 'excel' ? 'xlsx' : 'pdf'
  fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    .then(r => r.blob())
    .then(blob => descargarBlob(blob, `${sufijo} (${nombre}).${ext}`))
}

function fmt(val) {
  if (val == null) return '—'
  return 'L ' + Number(val).toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function netoClass(val) {
  return Number(val) < 0 ? 'text-red-600' : 'text-emerald-700'
}

// Variante para fondos oscuros (footer de totales, bg-slate-800)
function netoClassDark(val) {
  return Number(val) < 0 ? 'text-red-400' : 'text-emerald-300'
}

function fmtDate(d) {
  if (!d) return '—'
  const date = new Date(String(d).slice(0, 10) + 'T00:00:00')
  if (isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('es-HN', { year: 'numeric', month: 'long', day: 'numeric' })
}
</script>

<template>
  <div>
    <!-- Back + header -->
    <div class="flex items-center gap-3 mb-5">
      <button @click="router.push('/planillas')" class="text-slate-400 hover:text-slate-600 transition">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-5 h-5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
        </svg>
      </button>
      <div class="flex-1">
        <h2 class="text-xl font-bold text-slate-800">{{ store.planilla?.nombre_planilla ?? 'Cargando...' }}</h2>
      </div>
    </div>

    <div v-if="state.loading" class="flex flex-col items-center justify-center py-24 gap-3 bg-white rounded-xl border border-slate-200">
      <svg class="w-10 h-10 animate-spin text-blue-600" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
      </svg>
      <p class="text-sm text-slate-500">Cargando Información...</p>
    </div>

    <template v-else-if="store.planilla">
      <!-- Info bar -->
      <div class="bg-white rounded-xl border border-gray-200 p-4 mb-5">
        <div class="flex flex-wrap gap-6 text-sm">
          <div>
            <span class="text-slate-400">Tipo</span>
            <p class="font-semibold text-slate-700 mt-0.5">{{ store.planilla.tipo_planilla }}</p>
          </div>
          <div>
            <span class="text-slate-400">Fecha</span>
            <p class="font-semibold text-slate-700 mt-0.5">{{ fmtDate(store.planilla.fecha_generada) }}</p>
          </div>
          <div>
            <span class="text-slate-400">Empleados</span>
            <p class="font-semibold text-slate-700 mt-0.5">{{ store.planilla.detalles?.length ?? 0 }}</p>
          </div>
          <div>
            <span class="text-slate-400">Total Neto</span>
            <p :class="netoClass(totales.salario_neto)" class="font-bold text-base mt-0.5">{{ fmt(totales.salario_neto) }}</p>
          </div>
          <div>
            <span class="text-slate-400">Estado</span>
            <p class="mt-0.5">
              <span :class="esCerrada ? 'bg-slate-100 text-slate-600' : 'bg-emerald-100 text-emerald-700'" class="text-xs font-semibold px-2.5 py-1 rounded-full">
                {{ store.planilla.estado }}
              </span>
            </p>
          </div>
        </div>
        <!-- Botones en su propia barra, desde la izquierda: al no caber en una línea bajan sin dejar hueco -->
        <div class="flex flex-wrap gap-2 mt-4 pt-4 border-t border-slate-100 empty:hidden *:whitespace-nowrap">
          <template v-if="authStore.puede('planillas.exportar')">
          <button
            @click="exportarPdf"
            class="flex items-center gap-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            PDF General
          </button>
          <button
            @click="exportarExcel"
            title="Excel con el detalle completo de la planilla (todos los campos)"
            class="flex items-center gap-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
              <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
              <path stroke-linecap="round" d="M3 9.75h18M3 15h18M9.75 4.5v15M15 4.5v15" />
            </svg>
            Excel General
          </button>
          <button
            @click="exportarPago"
            title="Excel con Empleado y Salario Neto (solo empleados con cuenta bancaria registrada), ordenado alfabéticamente"
            class="flex items-center gap-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
              <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3M3.75 19.5h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5z" />
            </svg>
            Generar Pago
          </button>
          <!-- Exportar Bancos: empleados con cuenta bancaria registrada (transferencia) -->
          <div
            title="Empleados que cobran por transferencia bancaria (tienen cuenta registrada)"
            class="flex items-stretch border border-slate-300 rounded-lg overflow-hidden"
          >
            <span class="flex items-center gap-2 px-3 text-sm font-medium text-slate-700 bg-white">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 21h19.5M4.5 3h15l-1.5 3.75h-12L4.5 3zM4.5 21V9.75m15 11.25V9.75M3 9.75h18M6.75 12.75v5.25M11.25 12.75v5.25M12.75 12.75v5.25M17.25 12.75v5.25" />
              </svg>
              Bancos
            </span>
            <button
              @click="exportarPagoPorMetodo('bancos', 'excel')"
              title="Excel"
              class="px-2.5 border-l border-slate-300 hover:bg-slate-50 text-emerald-600 transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
                <path stroke-linecap="round" d="M3 9.75h18M3 15h18M9.75 4.5v15M15 4.5v15" />
              </svg>
            </button>
            <button
              @click="exportarPagoPorMetodo('bancos', 'pdf')"
              title="PDF"
              class="px-2.5 border-l border-slate-300 hover:bg-slate-50 text-red-600 transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
            </button>
          </div>

          <!-- Exportar Cheques: empleados sin cuenta bancaria registrada -->
          <div
            title="Empleados que cobran por cheque (sin cuenta bancaria registrada)"
            class="flex items-stretch border border-slate-300 rounded-lg overflow-hidden"
          >
            <span class="flex items-center gap-2 px-3 text-sm font-medium text-slate-700 bg-white">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3M3.75 19.5h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5z" />
              </svg>
              Cheques
            </span>
            <button
              @click="exportarPagoPorMetodo('cheques', 'excel')"
              title="Excel"
              class="px-2.5 border-l border-slate-300 hover:bg-slate-50 text-emerald-600 transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <rect x="3" y="4.5" width="18" height="15" rx="1.5" />
                <path stroke-linecap="round" d="M3 9.75h18M3 15h18M9.75 4.5v15M15 4.5v15" />
              </svg>
            </button>
            <button
              @click="exportarPagoPorMetodo('cheques', 'pdf')"
              title="PDF"
              class="px-2.5 border-l border-slate-300 hover:bg-slate-50 text-red-600 transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
            </button>
          </div>
          </template>
          <button
            v-if="editable"
            @click="abrirActualizarMarcas"
            title="Recalcula los días trabajados desde las marcas del reloj y las marcas incompletas justificadas"
            class="flex items-center gap-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
              <path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            Actualizar marcas
          </button>

          <!-- Cerrar va al extremo derecho, separado de los demás botones, para no presionarlo por error -->
          <div v-if="!esCerrada && authStore.puede('planillas.cerrar')" class="ml-auto pl-4">
            <button
              @click="abrirConfirmCerrar"
              :disabled="state.cerrando"
              class="flex items-center gap-2 bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
              {{ state.cerrando ? 'Cerrando...' : 'Cerrar Planilla' }}
            </button>
          </div>
        </div>
      </div>

      <p v-if="editable" class="text-xs text-slate-400 mb-2">
        Los campos numéricos se guardan al salir de la celda. Los campos con
        <svg class="w-3 h-3 inline -mt-0.5" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108" /></svg>
        se editan con un clic (abren un formulario corto).
      </p>

      <!-- Grilla -->
      <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div class="overflow-auto max-h-[65vh]">
          <table class="w-full text-xs table-fixed">
            <colgroup>
              <col style="width:260px">
              <col style="width:55px">
              <col style="width:100px">
              <col style="width:90px">
              <col style="width:90px">
              <col v-if="mostrarColumnasFijos" style="width:85px">
              <col style="width:85px">
              <col v-if="mostrarColumnasFijos" style="width:85px">
              <col v-if="mostrarColumnasFijos" style="width:85px">
              <col style="width:85px">
              <col style="width:85px">
              <col style="width:90px">
              <col style="width:85px">
              <col style="width:85px">
              <col style="width:90px">
              <col style="width:105px">
              <col style="width:110px">
            </colgroup>
            <thead class="sticky top-0 z-10">
              <tr class="bg-slate-800 text-white text-left">
                <th class="px-3 py-2.5 font-semibold">Empleado</th>
                <th class="px-2 py-2.5 font-semibold text-right">Días</th>
                <th class="px-2 py-2.5 font-semibold text-right">Sal. Base</th>
                <th class="px-2 py-2.5 font-semibold text-right">H. Extra</th>
                <th class="px-2 py-2.5 font-semibold text-right">Otros Ing.</th>
                <th v-if="mostrarColumnasFijos" class="px-2 py-2.5 font-semibold text-right">IHSS</th>
                <th class="px-2 py-2.5 font-semibold text-right">RAP</th>
                <th v-if="mostrarColumnasFijos" class="px-2 py-2.5 font-semibold text-right">ISR</th>
                <th v-if="mostrarColumnasFijos" class="px-2 py-2.5 font-semibold text-right">Crefisa</th>
                <th class="px-2 py-2.5 font-semibold text-right">Transp.</th>
                <th class="px-2 py-2.5 font-semibold text-right">Radios</th>
                <th class="px-2 py-2.5 font-semibold text-right">I. Vecinal</th>
                <th class="px-2 py-2.5 font-semibold text-right">Uniforme</th>
                <th class="px-2 py-2.5 font-semibold text-right">Garden</th>
                <th class="px-2 py-2.5 font-semibold text-right">Otras Ded.</th>
                <th class="px-3 py-2.5 font-semibold text-right text-red-300">Ded. Neta</th>
                <th class="px-3 py-2.5 font-semibold text-right text-emerald-300">Sal. Neto</th>
              </tr>
            </thead>

            <tbody v-if="!store.planilla.detalles?.length">
              <tr>
                <td :colspan="totalColumnas" class="px-4 py-10 text-center text-slate-400">Sin empleados en esta planilla.</td>
              </tr>
            </tbody>

            <template v-for="grupo in grupos" :key="grupo.departamento">
              <tbody>
                <tr>
                  <td :colspan="totalColumnas" class="px-3 py-1.5 bg-amber-50 text-amber-800 font-bold uppercase tracking-wide text-[11px] truncate">
                    {{ grupo.departamento }}
                  </td>
                </tr>

                <tr
                  v-for="d in grupo.filas"
                  :key="d.id"
                  class="border-b border-gray-100 hover:bg-slate-50 transition-colors"
                >
                  <td class="px-3 py-1.5 font-medium text-slate-800 truncate" :title="`${d.empleado?.nombres} ${d.empleado?.apellidos}`">
                    {{ d.empleado?.nombres }} {{ d.empleado?.apellidos }}
                  </td>
                  <td class="px-1 py-1">
                    <input
                      v-if="editable" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2"
                      :value="valorCelda(d, 'dias_trabajados', d.dias_trabajados || '')" placeholder="0"
                      @input="escribirCelda(d, 'dias_trabajados', $event)"
                      :data-dias-id="d.id"
                      @focus="$event.target.select()"
                      @blur="onBlurCampo(d, 'dias_trabajados', $event)" @keyup.enter="onEnterDias(d, $event)"
                      class="celda-input" />
                    <span v-else class="celda-texto">{{ d.dias_trabajados }}</span>
                  </td>
                  <td class="px-2 py-1.5 text-right text-slate-700">{{ fmt(d.salario_base) }}</td>

                  <td class="px-1 py-1 text-right">
                    <button
                      v-if="editable" @click="abrirModalHoras(d)"
                      class="celda-btn"
                      :title="d.horas_extras ? `${d.horas_extras} hora(s) extra${d.recargo_horas_extras ? ` +${d.recargo_horas_extras}%` : ''}` : 'Registrar horas extra'"
                    >
                      {{ fmt(d.monto_horas_extras) }}
                    </button>
                    <span v-else class="celda-texto">{{ fmt(d.monto_horas_extras) }}</span>
                  </td>

                  <td class="px-1 py-1 text-right">
                    <button
                      v-if="editable" @click="abrirModalIngreso(d)"
                      class="celda-btn text-emerald-700" :title="d.desc_ingresos || 'Registrar otro ingreso'"
                    >
                      {{ fmt(d.otros_ingresos) }}
                    </button>
                    <span v-else class="celda-texto text-emerald-600">{{ fmt(d.otros_ingresos) }}</span>
                  </td>

                  <td v-if="mostrarColumnasFijos" class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'ihss')" @input="escribirCelda(d, 'ihss', $event)" @blur="onBlurCampo(d, 'ihss', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.ihss) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'retencion_ahorro')" @input="escribirCelda(d, 'retencion_ahorro', $event)" @blur="onBlurCampo(d, 'retencion_ahorro', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.retencion_ahorro) }}</span>
                  </td>
                  <td v-if="mostrarColumnasFijos" class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'isr')" @input="escribirCelda(d, 'isr', $event)" @blur="onBlurCampo(d, 'isr', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.isr) }}</span>
                  </td>
                  <td v-if="mostrarColumnasFijos" class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'crefisa')" @input="escribirCelda(d, 'crefisa', $event)" @blur="onBlurCampo(d, 'crefisa', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.crefisa) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'transporte')" @input="escribirCelda(d, 'transporte', $event)" @blur="onBlurCampo(d, 'transporte', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.transporte) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'radios')" @input="escribirCelda(d, 'radios', $event)" @blur="onBlurCampo(d, 'radios', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.radios) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'i_vecinal')" @input="escribirCelda(d, 'i_vecinal', $event)" @blur="onBlurCampo(d, 'i_vecinal', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.i_vecinal) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'uniforme')" @input="escribirCelda(d, 'uniforme', $event)" @blur="onBlurCampo(d, 'uniforme', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.uniforme) }}</span>
                  </td>
                  <td class="px-1 py-1">
                    <input v-if="editable" type="text" inputmode="decimal" :value="valorCelda(d, 'garden')" @input="escribirCelda(d, 'garden', $event)" @blur="onBlurCampo(d, 'garden', $event)" @keyup.enter="$event.target.blur()" class="celda-input" />
                    <span v-else class="celda-texto">{{ fmt(d.garden) }}</span>
                  </td>

                  <td class="px-1 py-1 text-right">
                    <button
                      v-if="editable" @click="abrirModalDeduccion(d)"
                      class="celda-btn text-red-600" :title="d.desc_otras_deducciones || 'Registrar otra deducción'"
                    >
                      {{ fmt(d.otras_deducciones) }}
                    </button>
                    <span v-else class="celda-texto text-red-600">{{ fmt(d.otras_deducciones) }}</span>
                  </td>

                  <td class="px-3 py-1.5 text-right font-medium text-red-600">{{ fmt(d.deduccion_neta) }}</td>
                  <td :class="netoClass(d.salario_neto)" class="px-3 py-1.5 text-right font-bold">{{ fmt(d.salario_neto) }}</td>
                </tr>

                <!-- Subtotal del departamento -->
                <tr class="bg-amber-100/60 font-semibold text-[11px]">
                  <td class="px-3 py-1.5 truncate" :title="`SUBTOTAL: ${grupo.departamento}`">SUBTOTAL: {{ grupo.departamento }}</td>
                  <td class="px-2 py-1.5 text-right">{{ grupo.subtotal.dias_trabajados }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.salario_base) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.monto_horas_extras) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.otros_ingresos) }}</td>
                  <td v-if="mostrarColumnasFijos" class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.ihss) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.retencion_ahorro) }}</td>
                  <td v-if="mostrarColumnasFijos" class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.isr) }}</td>
                  <td v-if="mostrarColumnasFijos" class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.crefisa) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.transporte) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.radios) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.i_vecinal) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.uniforme) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.garden) }}</td>
                  <td class="px-2 py-1.5 text-right">{{ fmt(grupo.subtotal.otras_deducciones) }}</td>
                  <td class="px-3 py-1.5 text-right text-red-700">{{ fmt(grupo.subtotal.deduccion_neta) }}</td>
                  <td :class="netoClass(grupo.subtotal.salario_neto)" class="px-3 py-1.5 text-right">{{ fmt(grupo.subtotal.salario_neto) }}</td>
                </tr>
              </tbody>
            </template>

            <tfoot v-if="store.planilla.detalles?.length > 0" class="sticky bottom-0 z-10">
              <tr class="bg-slate-800 text-white font-bold text-xs">
                <td class="px-3 py-2.5">TOTAL GENERAL</td>
                <td class="px-2 py-2.5 text-right">{{ totales.dias_trabajados }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.salario_base) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.monto_horas_extras) }}</td>
                <td class="px-2 py-2.5 text-right text-emerald-300">{{ fmt(totales.otros_ingresos) }}</td>
                <td v-if="mostrarColumnasFijos" class="px-2 py-2.5 text-right">{{ fmt(totales.ihss) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.retencion_ahorro) }}</td>
                <td v-if="mostrarColumnasFijos" class="px-2 py-2.5 text-right">{{ fmt(totales.isr) }}</td>
                <td v-if="mostrarColumnasFijos" class="px-2 py-2.5 text-right">{{ fmt(totales.crefisa) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.transporte) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.radios) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.i_vecinal) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.uniforme) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.garden) }}</td>
                <td class="px-2 py-2.5 text-right">{{ fmt(totales.otras_deducciones) }}</td>
                <td class="px-3 py-2.5 text-right text-red-300">{{ fmt(totales.deduccion_neta) }}</td>
                <td :class="netoClassDark(totales.salario_neto)" class="px-3 py-2.5 text-right text-sm">{{ fmt(totales.salario_neto) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </template>

    <!-- Modal chico: Horas Extra -->
    <Teleport to="body">
      <div v-if="modalHoras.abierto" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/50" @click="modalHoras.abierto = false" />
        <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
          <h3 class="font-bold text-slate-800 text-base mb-1">Horas extra</h3>
          <p class="text-sm text-slate-500 mb-4">
            {{ modalHoras.detalle?.empleado?.nombres }} {{ modalHoras.detalle?.empleado?.apellidos }}
          </p>

          <div v-if="modalHoras.error" class="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2.5 mb-4 text-xs">
            {{ modalHoras.error }}
          </div>

          <label class="field-label">¿Cuántas horas extra trabajó?</label>
          <input v-model.number="modalHoras.horas" type="text" inputmode="decimal" class="field-input" autofocus />

          <p class="text-xs text-slate-500 mt-3 mb-1.5">Recargo (opcional)</p>
          <div class="flex flex-wrap gap-x-4 gap-y-2">
            <label v-for="r in RECARGOS_HORAS" :key="r.valor" class="flex items-center gap-1.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox" class="cursor-pointer"
                :checked="modalHoras.recargo === r.valor" @change="marcarRecargo(r.valor)"
              />
              {{ r.etiqueta }} <span class="text-slate-400">(+{{ r.valor }}%)</span>
            </label>
          </div>

          <div class="bg-slate-50 rounded-xl p-3 mt-3 text-center">
            <p class="text-xs text-slate-400 mb-0.5">
              Monto calculado (salario diario ÷ 8 × horas{{ modalHoras.recargo ? ` + ${modalHoras.recargo}%` : '' }})
            </p>
            <p class="font-bold text-slate-800 text-lg">{{ fmt(montoHorasPreview) }}</p>
          </div>

          <div class="flex justify-end gap-3 mt-5">
            <button @click="modalHoras.abierto = false" class="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 transition">Cancelar</button>
            <button
              @click="guardarModalHoras" :disabled="modalHoras.guardando"
              class="px-5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-sm rounded-lg transition"
            >
              {{ modalHoras.guardando ? 'Guardando...' : 'Guardar' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Modal chico compartido: Otros Ingresos / Otras Deducciones -->
    <Teleport to="body">
      <div v-if="modalMonto.abierto" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/50" @click="modalMonto.abierto = false" />
        <div class="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
          <h3 class="font-bold text-slate-800 text-base mb-1">{{ modalMontoTitulo }}</h3>
          <p class="text-sm text-slate-500 mb-4">
            {{ modalMonto.detalle?.empleado?.nombres }} {{ modalMonto.detalle?.empleado?.apellidos }}
          </p>

          <div v-if="modalMonto.error" class="bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2.5 mb-4 text-xs">
            {{ modalMonto.error }}
          </div>

          <!-- Formulario para agregar un concepto (o editar el seleccionado en la tabla) -->
          <div class="flex items-end gap-2">
            <div class="flex-1">
              <label class="field-label">Concepto</label>
              <input
                id="modal-monto-concepto"
                v-model="modalMonto.concepto"
                maxlength="50" class="field-input" placeholder="Ej. Bono, Evento..."
                autofocus @keyup.enter="guardarItemModal"
              />
            </div>
            <div class="w-28">
              <label class="field-label">Monto (L)</label>
              <input
                v-model="modalMonto.monto"
                type="text" inputmode="decimal" class="field-input"
                @keyup.enter="guardarItemModal"
              />
            </div>
            <button
              @click="guardarItemModal" :disabled="!puedeAgregarItem"
              class="px-3 py-2 bg-slate-700 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition"
            >
              {{ modalMonto.seleccionado === null ? 'Agregar' : 'Actualizar' }}
            </button>
          </div>
          <p v-if="modalMonto.seleccionado !== null" class="text-xs text-blue-600 mt-1.5">
            Editando el concepto seleccionado. Haga clic de nuevo en el renglón para cancelar.
          </p>

          <!-- Tabla de conceptos ya agregados -->
          <div class="mt-4 border border-slate-200 rounded-lg overflow-hidden">
            <table class="w-full text-sm">
              <thead>
                <tr class="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <th class="px-3 py-2 text-left">Concepto</th>
                  <th class="px-3 py-2 text-right">Monto</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="modalMonto.items.length === 0">
                  <td colspan="2" class="px-3 py-4 text-center text-slate-400 text-xs">Sin conceptos agregados.</td>
                </tr>
                <tr
                  v-for="(item, idx) in modalMonto.items" :key="idx"
                  @click="seleccionarItemModal(idx)"
                  class="border-b border-slate-100 last:border-b-0 cursor-pointer transition"
                  :class="modalMonto.seleccionado === idx ? 'bg-blue-50' : 'hover:bg-slate-50'"
                >
                  <td class="px-3 py-2 text-slate-700">{{ item.concepto }}</td>
                  <td class="px-3 py-2 text-right font-medium text-slate-700">{{ fmt(item.monto) }}</td>
                </tr>
              </tbody>
              <tfoot v-if="modalMonto.items.length > 0">
                <tr class="bg-slate-50 border-t border-slate-200 font-semibold">
                  <td class="px-3 py-2 text-slate-600">Total</td>
                  <td class="px-3 py-2 text-right text-slate-800">{{ fmt(modalMontoTotal) }}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div class="flex justify-between items-center gap-3 mt-3">
            <button
              @click="eliminarItemModal" :disabled="modalMonto.seleccionado === null"
              class="px-3 py-1.5 text-xs font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              Eliminar seleccionado
            </button>

            <div class="flex gap-3">
              <button @click="modalMonto.abierto = false" class="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 transition">Cancelar</button>
              <button
                @click="guardarModalMonto" :disabled="modalMonto.guardando || modalMonto.seleccionado !== null"
                :title="modalMonto.seleccionado !== null ? 'Actualice o cancele la edición del concepto seleccionado primero' : ''"
                class="px-5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-sm rounded-lg transition"
              >
                {{ modalMonto.guardando ? 'Guardando...' : 'Guardar' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Modal actualizar marcas -->
    <Teleport to="body">
      <div
        v-if="marcas.abierto"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        @click.self="cerrarActualizarMarcas"
      >
        <div class="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4">
          <div>
            <h3 class="text-base font-bold text-slate-800">Actualizar días desde las marcas</h3>
            <p class="text-xs text-slate-500 mt-0.5">
              Recalcula los días trabajados de los empleados con código biométrico: días con entrada y salida más los días justificados.
              Reemplaza los días escritos a mano en esas filas.
            </p>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="field-label">Desde</label>
              <input v-model="marcas.desde" type="date" class="field-input" @change="revisarMarcas" />
            </div>
            <div>
              <label class="field-label">Hasta</label>
              <input v-model="marcas.hasta" type="date" :min="marcas.desde" class="field-input" @change="revisarMarcas" />
            </div>
          </div>

          <p v-if="marcas.revisando" class="text-sm text-slate-500">Revisando las marcas...</p>
          <p v-if="marcas.error" class="text-sm rounded-lg bg-red-50 border border-red-200 text-red-700 px-3 py-2">{{ marcas.error }}</p>

          <template v-if="marcas.resultado">
            <p v-if="!marcas.resultado.cambios.length" class="text-sm rounded-lg bg-slate-50 border border-slate-200 text-slate-600 px-3 py-2">
              Los días ya coinciden con las marcas del período: no hay nada que cambiar.
            </p>
            <div v-else class="rounded-xl border border-slate-200 overflow-hidden">
              <div class="px-4 py-2 bg-slate-50 text-xs text-slate-600">
                <strong class="text-slate-800">{{ marcas.resultado.cambios.length }}</strong> empleado(s) cambiarán sus días:
              </div>
              <div class="max-h-60 overflow-y-auto">
                <table class="w-full text-sm">
                  <tbody>
                    <tr v-for="c in marcas.resultado.cambios" :key="c.empleado" class="border-t border-slate-100">
                      <td class="px-4 py-1.5 text-slate-700">{{ c.empleado }}</td>
                      <td class="px-4 py-1.5 text-right whitespace-nowrap">
                        <span class="text-slate-400">{{ c.antes }}</span>
                        <span class="text-slate-400 mx-1">→</span>
                        <strong :class="c.despues > c.antes ? 'text-emerald-700' : 'text-amber-700'">{{ c.despues }}</strong>
                        <span class="text-slate-400 text-xs"> días</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <p v-if="marcas.resultado.sin_marcas.length" class="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
              <strong>Sin ninguna marca en el período</strong> (no se tocan; revíselos a mano):
              {{ marcas.resultado.sin_marcas.join(', ') }}.
            </p>
            <p class="text-xs text-slate-400">
              {{ marcas.resultado.con_codigo }} empleado(s) con código biométrico.
              <template v-if="marcas.resultado.sin_codigo">{{ marcas.resultado.sin_codigo }} sin código no se tocan.</template>
            </p>
          </template>

          <div class="flex justify-end gap-3 pt-1">
            <button type="button" @click="cerrarActualizarMarcas" :disabled="marcas.aplicando"
              class="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60">
              Cancelar
            </button>
            <button type="button" @click="aplicarMarcas"
              :disabled="marcas.aplicando || marcas.revisando || !marcas.resultado?.cambios.length"
              class="px-5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold transition-colors">
              {{ marcas.aplicando ? 'Actualizando...' : 'Actualizar días' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Modal confirmación cerrar planilla -->
    <Teleport to="body">
      <div
        v-if="showConfirmCerrar"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        @click.self="cancelarCerrar"
      >
        <div class="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">

          <!-- Encabezado -->
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
              <svg class="w-5 h-5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
            </div>
            <div>
              <h3 class="text-base font-bold text-slate-800">Cerrar planilla</h3>
              <p class="text-xs text-slate-500 mt-0.5">¿Seguro que quieres cerrar esta planilla?</p>
            </div>
          </div>

          <!-- Detalle -->
          <div class="bg-slate-50 rounded-xl border border-slate-200 px-4 py-3 text-sm">
            <div class="flex justify-between items-center">
              <span class="text-slate-500">Planilla</span>
              <span class="font-semibold text-slate-800">{{ store.planilla?.nombre_planilla }}</span>
            </div>
          </div>

          <p class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Las cuotas de Ingresos/Deducciones que sigan en sus celdas contarán como pagadas y
            ya no podrás editarla.
          </p>

          <!-- Acciones -->
          <div class="flex justify-end gap-3 pt-1">
            <button
              type="button"
              @click="cancelarCerrar"
              :disabled="state.cerrando"
              class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60"
            >
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
              Cancelar
            </button>
            <button
              type="button"
              @click="cerrar"
              :disabled="state.cerrando"
              class="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              <svg v-if="state.cerrando" class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              <svg v-else class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
              {{ state.cerrando ? 'Cerrando...' : 'Cerrar Planilla' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
@reference "tailwindcss";
.field-label  { @apply block text-xs font-medium text-slate-600 mb-1; }
.field-input  { @apply w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition; }
.celda-input  { @apply w-full text-right border border-transparent rounded px-1 py-0.5 text-xs bg-transparent hover:border-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-transparent focus:bg-white transition; }
.celda-texto  { @apply block text-right px-1 py-0.5 text-xs text-slate-700; }
.celda-btn    { @apply text-right w-full px-1 py-0.5 text-xs rounded hover:bg-blue-50 hover:underline decoration-dotted transition; }

/* Ningun numero debe partirse en dos lineas (ej. "L" arriba y el monto abajo) aunque la
   columna quede angosta para nombres largos en otras filas de la misma tabla. */
table th, table td { white-space: nowrap; }
table td.truncate  { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

</style>
