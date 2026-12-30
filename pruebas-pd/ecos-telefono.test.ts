/**
 * PD 2026-12-29: lo que la clínica escribe desde su teléfono, en un número de la Cloud API (`smb_message_echoes`).
 * Meta, Chatwoot y la base van SIMULADOS: nada aquí llama a producción. Se usan las clases de verdad
 * (`MetaController`, `BusinessStartupService`, `ChatwootService`), no una copia de su lógica.
 *
 *   npx tsx --test pruebas-pd/ecos-telefono.test.ts
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const TRABAJO = mkdtempSync(join(tmpdir(), 'ecos-'));
const ORIGEN = process.cwd();

const NUMERO_CLINICA = '18090000001';
const ID_NUMERO = '555000111222333';
const PACIENTE = '18095550101';
const JID = `${PACIENTE}@s.whatsapp.net`;
const BSUID = 'DO.1148659354160225';

const aviso = (value: any, field = 'smb_message_echoes') => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: META, ...value } }] }],
});
const META = { display_phone_number: NUMERO_CLINICA, phone_number_id: ID_NUMERO };
const eco = (extra: any = {}) => ({
  from: NUMERO_CLINICA,
  to: PACIENTE,
  to_user_id: BSUID,
  id: 'wamid.ECO1',
  timestamp: '1798570000',
  type: 'text',
  text: { body: 'Buenas tardes, le confirmo su cita' },
  ...extra,
});
const FICHA = { profile: { username: 'paciente.uno', name: 'Paciente Uno' }, wa_id: PACIENTE, user_id: BSUID };
const respira = () => new Promise((ok) => setTimeout(ok, 30));

let modulos: any;

before(async () => {
  // `INSTANCE_DIR` sale de la carpeta desde la que se arranca: se arranca en una de usar y tirar.
  process.env.DATABASE_PROVIDER ??= 'postgresql';
  process.env.DATABASE_CONNECTION_URI ??= 'postgresql://nadie:nadie@127.0.0.1:1/nada';
  process.env.CACHE_REDIS_ENABLED = 'false';
  process.env.CACHE_LOCAL_ENABLED = 'true';
  process.env.TELEMETRY_ENABLED = 'false';
  process.env.LOG_LEVEL = 'ERROR';
  mkdirSync(join(TRABAJO, 'instances'), { recursive: true });
  copyFileSync(join(ORIGEN, 'package.json'), join(TRABAJO, 'package.json')); // lo lee el registro (Logger) al cargarse
  process.chdir(TRABAJO);
  // El primero, como al arrancar: los módulos se importan en círculo. Y los bots propios de Evolution, apagados: leen la base.
  const { chatbotController } = await import('../src/api/server.module');
  chatbotController.emit = async () => undefined;
  modulos = {
    ecos: await import('../src/api/integrations/channel/meta/ecos-telefono'),
    ...(await import('../src/api/integrations/channel/meta/meta.controller')),
    ...(await import('../src/api/integrations/channel/meta/whatsapp.business.service')),
    ...(await import('../src/api/integrations/chatbot/chatwoot/services/chatwoot.service')),
  };
});

after(() => {
  process.chdir(ORIGEN);
  rmSync(TRABAJO, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
});

const apagar = (...apagadas: string[]) =>
  writeFileSync(join(TRABAJO, 'instances', 'pd-ecos-telefono.json'), JSON.stringify({ apagadas }));

describe('todos nacen encendidos, menos los apagados a propósito (pd-ecos-telefono.json)', () => {
  const carpeta = mkdtempSync(join(tmpdir(), 'ecos-lista-'));
  const ruta = join(carpeta, 'pd-ecos-telefono.json');
  after(() => rmSync(carpeta, { recursive: true, force: true }));

  it('sin archivo, cualquiera, también uno recién vinculado', () => {
    assert.equal(modulos.ecos.ecoEncendido('Una clínica nueva', carpeta, 1_000), true);
  });

  it('se relee solo: a los 30 s ya cuenta, y solo se apaga el que está en la lista', () => {
    writeFileSync(ruta, JSON.stringify({ apagadas: ['Zenithe 1 - API'] }));
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 1 - API', carpeta, 2_000), true, 'todavía vale lo leído antes');
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 1 - API', carpeta, 40_000), false);
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 2 - API', carpeta, 40_000), true);
  });

  it('una errata en el archivo NO enciende el que estaba apagado, ni apaga los demás', () => {
    writeFileSync(ruta, '{ "apagadas": ["Zenithe 1 - API", }');
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 1 - API', carpeta, 80_000), false);
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 2 - API', carpeta, 80_000), true);
  });

  it('borrar el archivo los enciende todos', () => {
    rmSync(ruta);
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 1 - API', carpeta, 120_000), true);
  });

  it('con el archivo de antes (la lista de los encendidos) no se apaga ninguno', () => {
    writeFileSync(ruta, JSON.stringify({ instancias: ['Zenithe 1 - API'] }));
    assert.equal(modulos.ecos.ecoEncendido('Zenithe 1 - API', carpeta, 160_000), true);
    assert.equal(modulos.ecos.ecoEncendido('Una clínica nueva', carpeta, 160_000), true);
  });
});

describe('a quién se le escribió', () => {
  const quien = (e: any, c?: any) => modulos.ecos.destinatarioDelEco(e, c);

  it('con el número visible, su teléfono y su identificador', () => {
    assert.deepEqual(quien(eco(), [FICHA]), { telefono: PACIENTE, bsuid: BSUID, ficha: FICHA });
  });

  it('con el número oculto Meta omite `to` y `wa_id`: queda su identificador', () => {
    const ficha = { profile: { username: 'x' }, user_id: BSUID };
    assert.deepEqual(quien(eco({ to: undefined }), [ficha]), { telefono: undefined, bsuid: BSUID, ficha });
  });

  it('con varias fichas en el aviso, la suya y no la primera', () => {
    const otra = { wa_id: '18095550999', user_id: 'DO.999' };
    assert.equal(quien(eco(), [otra, FICHA]).telefono, PACIENTE);
  });

  it('sin fichas (como en el ejemplo de Meta), el `to`', () => {
    assert.equal(quien(eco({ to_user_id: undefined })).telefono, PACIENTE);
  });
});

/** Un `MetaController` de verdad con dos números falsos detrás. */
function controlador() {
  const pasados: any = { ecos: [], mensajes: [] };
  const canal = (nombre: string) => ({
    recibirEcosDelTelefono: async (v: any) => void pasados.ecos.push([nombre, v]),
    connectToWhatsapp: async (d: any) => void pasados.mensajes.push([nombre, d]),
  });
  const prisma: any = {
    instance: { findFirst: async ({ where }: any) => (where.number === ID_NUMERO ? { name: 'Uno' } : null) },
  };
  const c = new modulos.MetaController(prisma, { waInstances: { Uno: canal('Uno') } } as any);
  return { c, pasados };
}

describe('el aviso de Meta, al entrar', () => {
  it('🔴 lo del teléfono va a su número y NO al camino de los mensajes', async () => {
    const { c, pasados } = controlador();
    assert.deepEqual(await c.receiveWebhook(aviso({ message_echoes: [eco()] })), { status: 'success' });
    await respira();
    assert.equal(pasados.ecos.length, 1);
    assert.equal(pasados.ecos[0][1].message_echoes[0].id, 'wamid.ECO1');
    assert.equal(pasados.mensajes.length, 0);
  });

  it('un mensaje de paciente sigue igual, con el aviso intacto', async () => {
    const { c, pasados } = controlador();
    const a = aviso({ messages: [{ from: PACIENTE, id: 'wamid.P', type: 'text', text: { body: 'hola' } }] }, 'messages');
    await c.receiveWebhook(a);
    await respira();
    assert.equal(pasados.ecos.length, 0);
    assert.equal(pasados.mensajes.length, 1);
    assert.equal(pasados.mensajes[0][1], a, 'es el mismo objeto, sin copiar ni tocar');
  });

  it('si vienen juntos, no se pierde ninguno de los dos', async () => {
    const { c, pasados } = controlador();
    const a = aviso({ message_echoes: [eco()] });
    const paciente = { messages: [{ from: PACIENTE, id: 'wamid.P', type: 'text', text: { body: 'hola' } }] };
    a.entry[0].changes.push({ field: 'messages', value: { messaging_product: 'whatsapp', metadata: META, ...paciente } });
    await c.receiveWebhook(a);
    await respira();
    assert.equal(pasados.ecos.length, 1);
    assert.equal(pasados.mensajes.length, 1);
    assert.equal(pasados.mensajes[0][1].entry[0].changes[0].value.messages[0].id, 'wamid.P');
  });

  it('un número que no es de ninguna instancia no rompe nada', async () => {
    const { c, pasados } = controlador();
    const otro = { display_phone_number: '1', phone_number_id: '9' };
    assert.deepEqual(await c.receiveWebhook(aviso({ metadata: otro, message_echoes: [eco()] })), { status: 'success' });
    await respira();
    assert.equal(pasados.ecos.length, 0);
  });
});

/** Un número de la Cloud API de verdad (`BusinessStartupService`), con la base y Chatwoot simulados. */
function numero(guardados: any[] = [], nombre = 'Uno') {
  const visto: any = { chatwoot: [], creados: [], cambiados: [], avisos: [], fichas: [], estados: [] };
  const n: any = Object.create(modulos.BusinessStartupService.prototype);
  const por = (where: any) => (m: any) => {
    if (where.key) return m.key.id === where.key.equals;
    const [jid, mio] = where.AND.map((x: any) => x.key.equals);
    return m.key.remoteJid === jid && m.key.fromMe === mio;
  };
  Object.assign(n, {
    logger: { log() {}, info() {}, warn() {}, verbose() {}, error: (e: any) => assert.fail(String(e?.stack ?? e)) },
    instance: { name: nombre, id: 'i1' },
    localChatwoot: { enabled: true },
    localWebhook: {},
    localSettings: {},
    configService: {
      get: (k: string) => (({ CHATWOOT: { ENABLED: true }, S3: { ENABLE: false }, OPENAI: { ENABLED: false } }) as any)[k] ?? {},
    },
    prismaRepository: {
      message: {
        findFirst: async ({ where }: any) => guardados.find(por(where)) ?? null,
        create: async ({ data }: any) => void visto.creados.push(data),
        update: async (x: any) => void visto.cambiados.push(x),
      },
      messageUpdate: { create: async ({ data }: any) => void visto.estados.push(data) },
      contact: {
        findFirst: async () => ({ remoteJid: JID }),
        updateMany: async (x: any) => void visto.fichas.push(x),
        create: async (x: any) => void visto.fichas.push(x),
      },
    },
    chatwootService: {
      eventWhatsapp: async (evento: string, _i: any, cuerpo: any) => {
        visto.chatwoot.push([evento, cuerpo]);
        return { id: 77, inbox_id: 69, conversation_id: 4481 };
      },
    },
    loadChatwoot: async () => undefined,
    findSettings: async () => ({}),
    sendDataWebhook: (evento: string, d: any) => void visto.avisos.push([evento, d]),
  });
  Object.defineProperty(n, 'instanceId', { value: 'i1' });
  return { n, visto };
}
const valor = (ecos: any[], contacts: any = [FICHA]) => ({ messaging_product: 'whatsapp', metadata: META, contacts, message_echoes: ecos });

describe('el mensaje del teléfono, ya en su número', () => {
  const nombre = 'Zenithe 1 - API';
  before(() => apagar('Un número apagado'));

  it('🔴 entra en Chatwoot como SALIENTE, en el chat del paciente, y queda enlazado en la base', async () => {
    const { n, visto } = numero([], nombre);
    await n.recibirEcosDelTelefono(valor([eco()]));
    assert.equal(visto.chatwoot.length, 1);
    const [evento, cuerpo] = visto.chatwoot[0];
    assert.equal(evento, 'messages.upsert');
    assert.deepEqual(cuerpo.key, { id: 'wamid.ECO1', remoteJid: JID, fromMe: true, remoteJidUsername: 'paciente.uno' });
    assert.equal(cuerpo.message.conversation, 'Buenas tardes, le confirmo su cita');
    assert.equal(cuerpo.pushName, undefined, 'el nombre de la ficha es el del paciente, no el de quien escribe');
    assert.equal(visto.creados.length, 1);
    assert.equal(visto.creados[0].status, 'SERVER_ACK');
    assert.equal(visto.creados[0].chatwootConversationId, 4481);
  });

  it('no toca la ficha del paciente', async () => {
    const { n, visto } = numero([], nombre);
    await n.recibirEcosDelTelefono(valor([eco()]));
    assert.equal(visto.fichas.length, 0);
    assert.ok(!visto.avisos.some(([e]: any) => /contacts/i.test(e)));
  });

  it('una nota de voz y una foto entran como archivo', async () => {
    const { n, visto } = numero([], nombre);
    await n.recibirEcosDelTelefono(
      valor([
        eco({ id: 'a', type: 'audio', text: undefined, audio: { id: '1', voice: true, mime_type: 'audio/ogg' } }),
        eco({ id: 'b', type: 'image', text: undefined, image: { id: '2', caption: 'su panorámica' } }),
      ]),
    );
    assert.deepEqual(visto.chatwoot.map(([, c]: any) => c.messageType), ['audioMessage', 'imageMessage']);
    assert.equal(visto.chatwoot[0][1].message.audioMessage.ptt, true);
    assert.equal(visto.chatwoot[1][1].message.imageMessage.caption, 'su panorámica');
  });

  it('varios en un aviso: entran todos y en su orden', async () => {
    const { n, visto } = numero([], nombre);
    await n.recibirEcosDelTelefono(valor(['1', '2', '3'].map((id) => eco({ id }))));
    assert.deepEqual(visto.creados.map((m: any) => m.key.id), ['1', '2', '3']);
  });

  it('si Meta lo repite, no sale dos veces', async () => {
    const { n, visto } = numero([{ id: 'x', key: { id: 'wamid.ECO1', remoteJid: JID, fromMe: true } }], nombre);
    await n.recibirEcosDelTelefono(valor([eco()]));
    assert.equal(visto.chatwoot.length, 0);
    assert.equal(visto.creados.length, 0);
  });

  it('a quien oculta su número se le encuentra por su identificador', async () => {
    const { n, visto } = numero([], nombre);
    await n.recibirEcosDelTelefono(valor([eco({ to: undefined })], [{ profile: { username: 'x' }, user_id: BSUID }]));
    assert.equal(visto.chatwoot[0][1].key.remoteJid, BSUID);
  });

  it('quien empezó con el número oculto sigue en su chat aunque ahora venga su teléfono (Maricela)', async () => {
    const { n, visto } = numero([{ key: { id: 'v', remoteJid: BSUID, fromMe: false }, messageTimestamp: 1 }], nombre);
    await n.recibirEcosDelTelefono(valor([eco()]));
    assert.equal(visto.chatwoot[0][1].key.remoteJid, BSUID);
  });

  it('editado en el teléfono: llega a Chatwoot y se corrige en la base', async () => {
    const { n, visto } = numero([{ id: 'm1', key: { id: 'wamid.VIEJO', remoteJid: JID, fromMe: true } }], nombre);
    const edit = { original_message_id: 'wamid.VIEJO', message: { type: 'text', text: { body: 'mañana a las 10' } } };
    await n.recibirEcosDelTelefono(valor([eco({ id: 'e', type: 'edit', text: undefined, edit })]));
    assert.equal(visto.chatwoot[0][0], 'messages.edit');
    assert.equal(visto.chatwoot[0][1].key.id, 'wamid.VIEJO');
    assert.equal(visto.chatwoot[0][1].editedMessage.conversation, 'mañana a las 10');
    assert.equal(visto.cambiados[0].data.status, 'EDITED');
    assert.equal(visto.creados.length, 0, 'no crea un mensaje suelto');
  });

  it('borrado en el teléfono: se borra en Chatwoot', async () => {
    const { n, visto } = numero([{ id: 'm1', key: { id: 'wamid.VIEJO', remoteJid: JID, fromMe: true } }], nombre);
    const revoke = { original_message_id: 'wamid.VIEJO' };
    await n.recibirEcosDelTelefono(valor([eco({ id: 'r', type: 'revoke', text: undefined, revoke })]));
    assert.equal(visto.chatwoot[0][0], 'messages.delete');
    assert.equal(visto.chatwoot[0][1].key.id, 'wamid.VIEJO');
    assert.equal(visto.estados[0].status, 'DELETED');
  });

  it('un número apagado a propósito no hace NADA', async () => {
    const { n, visto } = numero([], 'Un número apagado');
    await n.recibirEcosDelTelefono(valor([eco()]));
    assert.deepEqual([visto.chatwoot, visto.creados, visto.avisos], [[], [], []]);
  });

  it('el mensaje de un paciente sigue entrando como ENTRANTE y con su nombre', async () => {
    const { n, visto } = numero([], nombre);
    const de = { from: PACIENTE, from_user_id: BSUID, id: 'wamid.P', timestamp: '1798570001', type: 'text', text: { body: 'hola' } };
    await n.connectToWhatsapp({
      entry: [{ changes: [{ value: { metadata: META, contacts: [FICHA], messages: [de] } }] }],
    });
    const cuerpo = visto.chatwoot[0][1];
    assert.equal(cuerpo.key.fromMe, false);
    assert.equal(cuerpo.key.remoteJid, JID);
    assert.equal(cuerpo.pushName, 'Paciente Uno');
    assert.equal(cuerpo.status, undefined);
    assert.equal(visto.fichas.length, 1, 'su ficha sí se pone al día');
  });
});

/** El `ChatwootService` de verdad, con el cliente de Chatwoot simulado. */
function chatwoot() {
  const visto: any = { creados: [], enviados: [] };
  const s: any = Object.create(modulos.ChatwootService.prototype);
  Object.assign(s, {
    logger: { log() {}, info() {}, warn() {}, verbose() {}, error: (e: any) => assert.fail(String(e?.stack ?? e)) },
    provider: { accountId: 12, reopenConversation: true },
    waMonitor: {
      waInstances: {
        'Zenithe 1 - API': {
          integration: 'WHATSAPP-BUSINESS',
          textMessage: async (d: any) => void visto.enviados.push(d),
          mediaMessage: async (d: any) => void visto.enviados.push(d),
        },
      },
    },
    configService: { get: () => ({ BOT_CONTACT: false }) },
    prismaRepository: { message: { findFirst: async () => null } },
    clientCw: async () => ({
      messages: {
        create: async (x: any) => {
          visto.creados.push(x);
          return { id: 77, inbox_id: 69, conversation_id: x.conversationId };
        },
      },
    }),
    createConversation: async () => 4481,
  });
  return { s, visto };
}

describe('el mensaje del teléfono, en Chatwoot', () => {
  const zenithe = { instanceName: 'Zenithe 1 - API', instanceId: 'i1' };

  it('🔴 sale con el letrero de "Enviado de forma externa" y con la marca que evita la vuelta', async () => {
    const { s, visto } = chatwoot();
    const enlazado = await s.eventWhatsapp('messages.upsert', zenithe, {
      key: { id: 'wamid.ECO1', remoteJid: JID, fromMe: true },
      message: { conversation: 'le confirmo su cita' },
      messageType: 'conversation',
    });
    assert.equal(enlazado.id, 77);
    const { conversationId, data } = visto.creados[0];
    assert.equal(conversationId, 4481);
    assert.equal(data.message_type, 'outgoing');
    assert.equal(data.content_attributes.external_echo, true);
    assert.equal(data.source_id, 'WAID:wamid.ECO1');
  });

  it('🔴 y cuando Chatwoot avisa de ese mensaje, NO se le vuelve a mandar al paciente', async () => {
    const { s, visto } = chatwoot();
    const deVuelta = (source_id: string | null) => ({
      event: 'message_created',
      message_type: 'outgoing',
      content: 'le confirmo su cita',
      conversation: {
        id: 4481,
        meta: { sender: { identifier: JID, phone_number: `+${PACIENTE}` } },
        messages: [{ id: 77, source_id }],
      },
      inbox: { name: 'WS 1 - API' },
    });
    assert.deepEqual(await s.receiveWebhook(zenithe, deVuelta('WAID:wamid.ECO1')), { message: 'bot' });
    assert.equal(visto.enviados.length, 0);

    // La contraprueba: lo escrito en Chatwoot (sin esa marca) sí intenta salir hacia el paciente.
    await s.receiveWebhook(zenithe, deVuelta(null)).catch(() => undefined);
    assert.equal(visto.enviados.length, 1, 'si esto no sale, la prueba de arriba no vigila nada');
  });
});
