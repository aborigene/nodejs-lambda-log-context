
// index.mjs — Node.js 18+ (ESM)
// Handler con logging Pino 'best effort' sin romper si pino no está disponible.

import { trace, context } from '@opentelemetry/api';

// Inicializador de logger con memoización y fallback a console
let _loggerPromise;

/**
 * Extrae trace.id y span.id del contexto activo de OpenTelemetry
 */
function getOtelContext() {
  try {
    // Obtener el span activo del contexto actual
    const activeContext = context.active();
    const span = trace.getSpan(activeContext);
    
    if (span) {
      const spanContext = span.spanContext();
      return {
        'trace.id': spanContext.traceId,
        'span.id': spanContext.spanId,
        'trace.flags': spanContext.traceFlags,
      };
    }
  } catch (err) {
    // Error al obtener contexto
    console.log('[DEBUG] Error getting OTEL context:', err.message);
  }
  return {};
}

/**
 * Inicializa el logger:
 * - Intenta importar dinámicamente 'pino'
 * - Si falla (no instalado o error de import), usa fallback basado en console
 * - Enriquece logs con trace.id y span.id de OpenTelemetry
 */
async function initLogger() {   
  if (_loggerPromise) return _loggerPromise;

  _loggerPromise = (async () => {
    try {
      // Carga dinámica para evitar fallo en tiempo de import si no existe el paquete
      const mod = await import('pino');
      const pino = mod.default ?? mod;

      const isPretty = process.env.PINO_PRETTY === 'true';
      const level = process.env.LOG_LEVEL || 'info';

      // Mixin para enriquecer logs con contexto de OpenTelemetry
      const mixinFn = () => getOtelContext();

      if (isPretty) {
        // En local puedes requerir pino-pretty; si no está, ignora
        try {
          return pino({
            level,
            mixin: mixinFn,
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'SYS:standard',
                ignore: 'pid,hostname',
              },
            },
          });
        } catch {
          // Si pino-pretty no está disponible, regresamos JSON estructurado
          return pino({ level, mixin: mixinFn });
        }
      }

      return pino({ level, mixin: mixinFn });
    } catch (err) {
      // Fallback: logger compatible con la API usada: info/warn/error/debug/child
      const base = (lvl, obj, msg) => {
        // Formato JSON estructurado, útil para CloudWatch Logs
        const otelContext = getOtelContext();
        console.log('[OTEL Context]', JSON.stringify(otelContext));
        const payload =
          typeof obj === 'object' && obj !== null
            ? { level: lvl, msg, ...otelContext, ...obj }
            : { level: lvl, msg, ...otelContext, details: obj };
        console.log(JSON.stringify(payload));
      };

      const fallbackLogger = {
        child(bindings = {}) {
          // Child crea un logger que añade bindings a cada mensaje
          return {
            info(obj, msg) {
              base('info', { ...bindings, ...(obj || {}) }, msg);
            },
            warn(obj, msg) {
              base('warn', { ...bindings, ...(obj || {}) }, msg);
            },
            error(obj, msg) {
              base('error', { ...bindings, ...(obj || {}) }, msg);
            },
            debug(obj, msg) {
              base('debug', { ...bindings, ...(obj || {}) }, msg);
            },
          };
        },
        info: (obj, msg) => base('info', obj, msg),
        warn: (obj, msg) => base('warn', obj, msg),
        error: (obj, msg) => base('error', obj, msg),
        debug: (obj, msg) => base('debug', obj, msg),
      };

      // Registro informativo de que estamos en modo fallback
      fallbackLogger.warn({ err: String(err) }, 'Pino no disponible; usando fallback logger');

      return fallbackLogger;
    }
  })();

  return _loggerPromise;
}

export const handler = async (event, context) => {
  const logger = await initLogger();

  // Nombre o ID del Pokémon (por defecto "pikachu")
  const pokemon = (event?.pokemon || 'pikachu').toString().trim().toLowerCase();

  // Child logger con contexto por invocación
  const log = logger.child({
    awsRequestId: context?.awsRequestId,
    functionName: context?.functionName,
    pokemon,
  });

  log.info({ event }, 'Inicio de invocación de Lambda');

  // Endpoint de PokéAPI
  const url = `https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(pokemon)}`;

  // Timeout seguro usando AbortController (por defecto 2500 ms)
  const controller = new AbortController();
  const timeoutMs = Number(process.env.FETCH_TIMEOUT_MS || 500);
  const timeout = setTimeout(() => {
    log.warn({ timeoutMs }, 'Abortando fetch por timeout');
    controller.abort();
  }, timeoutMs);

  try {
    log.info({ url }, 'Realizando solicitud HTTP a PokéAPI');

    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      log.error({ status: resp.status, details: text }, 'Respuesta no OK de PokéAPI');
      return {
        statusCode: resp.status,
        body: JSON.stringify({
          error: 'No se pudo obtener el Pokémon',
          status: resp.status,
          details: text,
        }),
      };
    }

    const data = await resp.json();

    // Normalizamos campos útiles
    const result = {
      id: data.id,
      name: data.name, // nombre en minúscula
      base_experience: data.base_experience,
      height: data.height, // decímetros
      weight: data.weight, // hectogramos
      abilities: data.abilities?.map((a) => ({
        name: a.ability?.name,
        is_hidden: a.is_hidden,
        slot: a.slot,
      })),
      types: data.types?.map((t) => t.type?.name),
      stats: data.stats?.map((s) => ({
        name: s.stat?.name,
        base_stat: s.base_stat,
        effort: s.effort,
      })),
      sprites: {
        front_default: data.sprites?.front_default,
        front_shiny: data.sprites?.front_shiny,
        official_artwork:
          data.sprites?.other?.['official-artwork']?.front_default,
      },
      moves_sample: (data.moves || [])
        .slice(0, 5)
        .map((m) => m.move?.name), // muestra 5 movimientos
      source: 'PokéAPI',
    };

    log.info({ id: result.id, name: result.name, types: result.types }, 'Pokémon obtenido correctamente');

    return {
      statusCode: 200,
      body: JSON.stringify(result),
    };
  } catch (err) {
    clearTimeout(timeout);
    const isAbort = err?.name === 'AbortError';
    if (isAbort) {
      log.error({ err: String(err) }, 'Tiempo de espera excedido al consultar PokéAPI');
    } else {
      log.error({ err: String(err) }, 'Fallo de red al consultar PokéAPI');
    }
    return {
      statusCode: isAbort ? 504 : 502,
      body: JSON.stringify({
        error: isAbort
          ? 'Tiempo de espera excedido al consultar PokéAPI'
          : 'Fallo de red al consultar PokéAPI',
        message: err?.message,
      }),
    };
  } finally {
    log.debug('Fin de invocación de Lambda');
  }
};
