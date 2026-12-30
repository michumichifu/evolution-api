/**
 * PD 2026-12-29: LO QUE LA CLÍNICA ESCRIBE DESDE SU TELÉFONO, EN UN NÚMERO DE LA CLOUD API.
 *
 * En un número con coexistencia (la app de WhatsApp Business y la Cloud API a la vez), lo que se escribe en el
 * teléfono, en WhatsApp Web o en otro dispositivo vinculado NO llega como `messages`: Meta lo manda en otro aviso,
 * `smb_message_echoes`, con los mensajes en `value.message_echoes`. Evolution no lo leía, así que en Chatwoot se veía
 * lo que escribía el paciente y no lo que le contestaban. Con el QR sí se veía ("Enviado de forma externa"), y por
 * eso se notó al dejar los clientes solo con la API oficial. Luis: "se supone que ya se puede ver lo que la clínica
 * contesta en su teléfono". Medido en Zenithe con las dos conexiones a la vez (2 nov a 6 dic 2026): 10.625 mensajes
 * de la clínica por el QR y ninguno por la API.
 *
 * 🔴 TODOS LOS NÚMEROS NACEN ENCENDIDOS. Luis, 30 dic 2026: "eso hay que activarlo siempre en cualquier teléfono/número
 * que vinculemos a Cloud API". Si algún día hay que apagar uno, se apunta en el volumen de instancias y se relee solo (no
 * pide reiniciar):
 *
 *     /evolution/instances/pd-ecos-telefono.json   ->   { "apagadas": ["Zenithe 1 - API"] }
 *
 * Lo que hay que saber en un número con bot: un mensaje escrito por una persona calla al bot 72 horas con ese paciente,
 * igual que si lo hubiera escrito desde Chatwoot.
 *
 * 🔴 Y hace falta la otra mitad: que la app de Meta esté suscrita al campo `smb_message_echoes` (App Dashboard ->
 * WhatsApp -> Configuración -> campos del webhook). Sin eso Meta no manda nada y aquí no falla nada.
 *
 * Doc de Meta: webhooks/reference/smb_message_echoes y business-scoped-user-ids (apartado smb_message_echoes).
 */
import { Logger } from '@config/logger.config';
import { INSTANCE_DIR } from '@config/path.config';
import { readFileSync } from 'fs';
import { join } from 'path';

const ARCHIVO = 'pd-ecos-telefono.json';
const SE_RELEE_CADA_MS = 30_000;

const logger = new Logger('EcosTelefono');

let memoria: { ruta: string; hasta: number; apagadas: Set<string> } | undefined;

/** ¿Este número pasa a Chatwoot lo que la clínica escribe desde su teléfono? */
export function ecoEncendido(instancia: string, dir: string = INSTANCE_DIR, ahora: number = Date.now()): boolean {
  const ruta = join(dir, ARCHIVO);

  if (!memoria || memoria.ruta !== ruta || memoria.hasta <= ahora) {
    let apagadas = new Set<string>();
    try {
      // Sin la lista no hay ninguna apagada. Es también el caso del archivo de antes, que decía cuáles se encendían.
      const lista = JSON.parse(readFileSync(ruta, 'utf8'))?.apagadas ?? [];
      if (!Array.isArray(lista)) throw new Error('"apagadas" tiene que ser una lista');
      apagadas = new Set(lista.map(String));
    } catch (error) {
      // Que no exista es lo normal: todos encendidos. Si existe y no se entiende (a medio escribir, una coma de más), se
      // avisa y se sigue con lo último que se leyó bien, para que una errata no encienda en silencio uno apagado.
      if (error?.code !== 'ENOENT') {
        logger.warn(`No se pudo leer ${ruta}: ${error?.message ?? error}`);
        if (memoria?.ruta === ruta) apagadas = memoria.apagadas;
      }
    }
    memoria = { ruta, hasta: ahora + SE_RELEE_CADA_MS, apagadas };
  }

  return !memoria.apagadas.has(instancia);
}

/** Los mensajes que trae el aviso. El campo se llama `smb_message_echoes` y la lista, `message_echoes`. */
export function ecosDe(value: any): any[] {
  for (const lista of [value?.message_echoes, value?.smb_message_echoes]) {
    if (Array.isArray(lista) && lista.length) return lista;
  }
  return [];
}

export function esAvisoDeEcos(change: any): boolean {
  return change?.field === 'smb_message_echoes' || (change?.field !== 'history' && ecosDe(change?.value).length > 0);
}

/**
 * A quién se le escribió. `to` es su teléfono y Meta lo OMITE si la persona oculta su número: entonces solo viene su
 * identificador fijo (`to_user_id`). `contacts` trae la ficha, y su `wa_id` es el mismo con el que esa persona escribe.
 */
export function destinatarioDelEco(eco: any, contactos: any): { telefono?: string; bsuid?: string; ficha?: any } {
  const fichas = Array.isArray(contactos) ? contactos.filter(Boolean) : [];
  const ficha =
    fichas.find((f) => (eco?.to_user_id && f.user_id === eco.to_user_id) || (eco?.to && f.wa_id === eco.to)) ??
    (fichas.length === 1 ? fichas[0] : undefined);

  return {
    telefono: ficha?.wa_id || eco?.to || undefined,
    bsuid: eco?.to_user_id || ficha?.user_id || undefined,
    ficha,
  };
}

/** Lo que quedó tras editar el mensaje en el teléfono, con la forma en que Evolution guarda los mensajes. */
export function contenidoEditado(eco: any): Record<string, any> | null {
  const nuevo = eco?.edit?.message;
  if (!nuevo) return null;
  if (nuevo.text?.body) return { conversation: nuevo.text.body };
  return nuevo.type && nuevo[nuevo.type] ? { [`${nuevo.type}Message`]: nuevo[nuevo.type] } : null;
}
