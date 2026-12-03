import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { ApiResponse } from '@/types/api';
import { validarApiKeyN8n } from '@/lib/auth/apiKeyN8n';
import { obtenerCatalogoExterno } from '@/lib/externo/turnos';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing Supabase environment variables');
}

const supabase = createClient(supabaseUrl, supabaseKey);

function validateApiKey(request: NextRequest): boolean {
  return validarApiKeyN8n(request);
}

export async function GET(request: NextRequest) {
  try {
    // Validar API Key
    if (!validateApiKey(request)) {
      return NextResponse.json<ApiResponse>({
        success: false,
        error: 'API Key no válida'
      }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const tipo = searchParams.get('tipo'); // 'recursos', 'deportes', 'horarios', 'precios', 'categorias', 'turnos', 'adicionales'

    switch (tipo) {
      case 'categorias':
      case 'turnos':
      case 'adicionales': {
        // Catálogo de salones/quinchos: categorías, tarifas, turnos y adicionales
        // leídos de la base (nada hardcodeado). El bot nunca debe inventar precios.
        const hoyArgentina = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Argentina/Buenos_Aires',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(new Date());

        const catalogo = await obtenerCatalogoExterno(supabase, hoyArgentina);
        if (!catalogo.body.success) {
          return NextResponse.json<ApiResponse>(catalogo.body, { status: catalogo.status });
        }

        const datos = catalogo.body.data as {
          categorias: { adicionales: unknown[] }[];
          turnos: unknown[];
          moneda: string;
        };

        if (tipo === 'turnos') {
          return NextResponse.json<ApiResponse>({ success: true, data: { turnos: datos.turnos } });
        }

        if (tipo === 'adicionales') {
          return NextResponse.json<ApiResponse>({
            success: true,
            data: {
              categorias: datos.categorias.map((categoria) => ({
                ...categoria,
                tarifas: undefined
              })),
              moneda: datos.moneda
            }
          });
        }

        return NextResponse.json<ApiResponse>(catalogo.body, { status: catalogo.status });
      }

      case 'recursos':
        // Las unidades de categorías con asignación automática (quinchos) no se listan:
        // el cliente elige el turno, nunca el número de unidad.
        const { data: recursos } = await supabase
          .from('recurso')
          .select('id_recurso, nombre, tipo_recurso, deporte, estado, id_categoria')
          .eq('activo', true)
          .eq('estado', 'DISPONIBLE')
          .order('nombre');

        const { data: categoriasAuto } = await supabase
          .from('recurso_categoria')
          .select('id_categoria, codigo')
          .eq('asignacion_automatica', true);

        const idsAuto = new Set((categoriasAuto || []).map(c => c.id_categoria));

        const recursosVisibles = (recursos || []).filter(
          r => r.id_categoria === null || !idsAuto.has(r.id_categoria)
        );

        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            recursos: recursosVisibles,
            total: recursosVisibles.length
          }
        });

      case 'deportes':
        const { data: deportes } = await supabase
          .from('recurso')
          .select('deporte')
          .eq('activo', true)
          .eq('estado', 'DISPONIBLE')
          .not('deporte', 'is', null);

        const deportesUnicos = [...new Set(deportes?.map(d => d.deporte) || [])];

        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            deportes: deportesUnicos,
            total: deportesUnicos.length
          }
        });

      case 'horarios':
        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            horarios_disponibles: [
              '08:00', '09:00', '10:00', '11:00', '12:00', '13:00',
              '14:00', '15:00', '16:00', '17:00', '18:00', '19:00',
              '20:00', '21:00'
            ],
            horario_apertura: '08:00',
            horario_cierre: '22:00',
            duracion_minima: '1 hora'
          }
        });

      case 'precios':
        const { data: precios } = await supabase
          .from('tarifa')
          .select('precio, recurso!inner(deporte)')
          .eq('activo', true)
          .eq('recurso.activo', true);

        const preciosPorDeporte = precios?.reduce((acc, tarifa) => {
          const recurso = Array.isArray(tarifa.recurso) ? tarifa.recurso[0] : tarifa.recurso;
          const deporte = recurso?.deporte;
          if (!deporte) return acc;
          if (!acc[deporte]) {
            acc[deporte] = {
              precio_min: tarifa.precio,
              precio_max: tarifa.precio,
              precio_promedio: tarifa.precio
            };
          } else {
            acc[deporte].precio_min = Math.min(acc[deporte].precio_min, tarifa.precio);
            acc[deporte].precio_max = Math.max(acc[deporte].precio_max, tarifa.precio);
          }
          return acc;
        }, {} as Record<string, { precio_min: number; precio_max: number; precio_promedio: number }>);

        const { data: preciosCategoria } = await supabase
          .from('tarifa_categoria')
          .select('tipo_cliente, precio, recurso_categoria!inner(codigo)')
          .eq('activo', true);

        const preciosPorCategoria = (preciosCategoria || []).reduce((acc, fila) => {
          const categoria = Array.isArray(fila.recurso_categoria) ? fila.recurso_categoria[0] : fila.recurso_categoria;
          if (!categoria?.codigo) return acc;
          (acc[categoria.codigo] ||= {})[fila.tipo_cliente] = Number(fila.precio);
          return acc;
        }, {} as Record<string, Record<string, number>>);

        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            precios_por_deporte: preciosPorDeporte || {},
            precios_por_categoria: preciosPorCategoria,
            moneda: 'ARS'
          }
        });

      default:
        // Información general
        const [
          { data: totalRecursos },
          { data: totalClientes },
          { data: reservasHoy }
        ] = await Promise.all([
          supabase
            .from('recurso')
            .select('id_recurso', { count: 'exact' })
            .eq('activo', true)
            .eq('estado', 'DISPONIBLE'),
          supabase
            .from('cliente')
            .select('id_cliente', { count: 'exact' }),
          supabase
            .from('reserva')
            .select('id_reserva', { count: 'exact' })
            .eq('fecha_reserva', new Date().toISOString().split('T')[0])
        ]);

        return NextResponse.json<ApiResponse>({
          success: true,
          data: {
            informacion_general: {
              recursos_disponibles: totalRecursos?.length || 0,
              clientes_registrados: totalClientes?.length || 0,
              reservas_hoy: reservasHoy?.length || 0,
              horario_atencion: '08:00 - 22:00',
              estado_sistema: 'Operativo'
            },
            endpoints_disponibles: [
              'GET /api/external/info?tipo=recursos - Lista de recursos',
              'GET /api/external/info?tipo=deportes - Tipos de deporte',
              'GET /api/external/info?tipo=horarios - Horarios disponibles',
              'GET /api/external/info?tipo=precios - Precios por deporte y por categoría',
              'GET /api/external/info?tipo=categorias - Salón Grande/Chico y Quinchos: tarifas, turnos y adicionales',
              'GET /api/external/info?tipo=turnos - Catálogo compartido de turnos',
              'GET /api/external/info?tipo=adicionales - Adicionales por categoría',
              'GET /api/external/disponibilidad?categoria=QUINCHO&fecha=AAAA-MM-DD&chat_id=... - Disponibilidad por turno',
              'POST /api/external/precio - Calcular importe de una reserva por turno',
              'POST /api/external/disponibilidad - Consultar disponibilidad',
              'POST /api/external/reservas - Crear reserva'
            ]
          }
        });
    }

  } catch (error) {
    return NextResponse.json<ApiResponse>({
      success: false,
      error: error instanceof Error ? error.message : 'Error interno del servidor'
    }, { status: 500 });
  }
}