import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../api/src/server.js';
import { emailLogs, getAdminNotificationEmails } from '../api/src/services/email.js';
import { getDriverProfile, getPassengerProfile, savePassengerProfile } from '../api/src/services/firestore.js';

const MOCK_SCRIPT_URL = 'https://script.google.com/macros/s/AKfyc_MOCK_ADMIN_NOTIFY_TEST/exec';
const VALID_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a';

describe('VaiCar Registration Admin Email Notifications', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    emailLogs.length = 0;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('resolves default, multi-recipient, deduplicated, and disabled ADMIN_NOTIFICATION_EMAILS', () => {
    delete process.env.ADMIN_NOTIFICATION_EMAILS;
    expect(getAdminNotificationEmails()).toEqual(['alanpkmorais@gmail.com']);

    process.env.ADMIN_NOTIFICATION_EMAILS = ' AlanPKMorais@gmail.com , ops@vaicar.app; alanpkmorais@gmail.com, not-an-email ';
    expect(getAdminNotificationEmails()).toEqual(['alanpkmorais@gmail.com', 'ops@vaicar.app']);

    process.env.ADMIN_NOTIFICATION_EMAILS = 'disabled';
    expect(getAdminNotificationEmails()).toEqual([]);

    process.env.ADMIN_NOTIFICATION_EMAILS = 'none';
    expect(getAdminNotificationEmails()).toEqual([]);
  });

  it('notifies alanpkmorais@gmail.com when a new passenger registers and escapes HTML safely', async () => {
    process.env.APPS_SCRIPT_URL = MOCK_SCRIPT_URL;
    delete process.env.ADMIN_NOTIFICATION_EMAILS;

    const sentPayloads: any[] = [];
    vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, options: any) => {
      sentPayloads.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const unique = Date.now();
    const uid = `pass-notify-${unique}`;
    const email = `passageiro.${unique}@teste.vaicar.app`;

    const res = await request(app)
      .post('/api/v1/auth/register-passenger')
      .send({
        uid,
        name: 'Maria <script>alert(1)</script> Silva',
        whatsapp: '+5512991234567',
        email,
        photoUrl: VALID_PHOTO,
        termsAccepted: true,
        hasCriminalRecordCheck: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.emailStatus).toBe('SENT');

    // Both user welcome email and admin notification email must be dispatched
    const passengerWelcome = sentPayloads.find((p) => p.to === email);
    const adminAlert = sentPayloads.find((p) => p.to === 'alanpkmorais@gmail.com');

    expect(passengerWelcome).toBeDefined();
    expect(adminAlert).toBeDefined();
    expect(adminAlert.subject).toContain('Novo Passageiro Cadastrado');
    expect(adminAlert.html).toContain(email);
    expect(adminAlert.html).toContain('https://wa.me/5512991234567');
    expect(adminAlert.html).toContain('https://vaicar.app/admin');
    expect(adminAlert.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(adminAlert.html).not.toContain('<script>alert(1)</script>');
    expect(adminAlert.text).toContain(email);

    const adminLog = emailLogs.find(
      (l) => l.template === 'ADMIN_NEW_PASSENGER_REGISTRATION' && l.to === 'alanpkmorais@gmail.com'
    );
    expect(adminLog).toBeDefined();
    expect(adminLog?.status).toBe('SENT');
  });

  it('notifies alanpkmorais@gmail.com with vehicle, plan, zones, and masked CPF when a new driver registers', async () => {
    process.env.APPS_SCRIPT_URL = MOCK_SCRIPT_URL;
    delete process.env.ADMIN_NOTIFICATION_EMAILS;

    const sentPayloads: any[] = [];
    vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, options: any) => {
      sentPayloads.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const unique = Date.now();
    const uid = `drv-notify-${unique}`;
    const email = `motorista.${unique}@teste.vaicar.app`;

    const res = await request(app)
      .post('/api/v1/auth/register-driver')
      .send({
        uid,
        name: 'Carlos Eduardo Mota',
        cpf: '11144477735',
        birthDate: '1989-07-15',
        whatsapp: '+5512998765432',
        email,
        photoUrl: VALID_PHOTO,
        cnhUrl: 'https://storage.googleapis.com/vaicar/cnh.jpg',
        crlvUrl: 'https://storage.googleapis.com/vaicar/crlv.jpg',
        professionalCategory: 'Motorista EAR',
        cnhNumber: '12345678901',
        subscriptionPlan: 'weekly_percent_10',
        vehicle: {
          type: 'car',
          brand: 'Chevrolet',
          model: 'Onix Plus',
          year: 2024,
          color: 'Branco',
          plate: 'BRA2E19',
        },
        operatingZones: ['Centro', 'Maresias'],
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.emailStatus).toBe('SENT');

    const driverWelcome = sentPayloads.find((p) => p.to === email);
    const adminAlert = sentPayloads.find((p) => p.to === 'alanpkmorais@gmail.com');

    expect(driverWelcome).toBeDefined();
    expect(adminAlert).toBeDefined();
    expect(adminAlert.subject).toContain('Novo Motorista Aguardando Aprovação');
    expect(adminAlert.subject).toContain('Carlos Eduardo Mota');
    expect(adminAlert.html).toContain('PENDING_APPROVAL');
    expect(adminAlert.html).toContain('Chevrolet Onix Plus 2024 (Branco)');
    expect(adminAlert.html).toContain('BRA2E19');
    expect(adminAlert.html).toContain('Comissão Semanal (10%)');
    expect(adminAlert.html).toContain('Centro, Maresias');
    expect(adminAlert.html).toContain('https://wa.me/5512998765432');
    expect(adminAlert.html).toContain('https://vaicar.app/admin');
    // CPF should be masked in email for security
    expect(adminAlert.html).toContain('***.444.777-**');
    expect(adminAlert.html).not.toContain('11144477735');

    const adminLog = emailLogs.find(
      (l) => l.template === 'ADMIN_NEW_DRIVER_REGISTRATION' && l.to === 'alanpkmorais@gmail.com'
    );
    expect(adminLog).toBeDefined();
    expect(adminLog?.status).toBe('SENT');
  });

  it('notifies admin on first-access passenger PIN signup, and does not repeat on subsequent logins', async () => {
    process.env.APPS_SCRIPT_URL = MOCK_SCRIPT_URL;
    delete process.env.ADMIN_NOTIFICATION_EMAILS;

    const sentPayloads: any[] = [];
    vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, options: any) => {
      sentPayloads.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const email = `pin.firstaccess.${Date.now()}@teste.vaicar.app`;

    const res = await request(app)
      .post('/api/v1/passengers/auth')
      .send({
        email,
        phone: '+5512997776655',
        name: 'Juliana Costa',
      });

    expect(res.status).toBe(200);
    expect(res.body.codeSent).toBe(true);

    const pinMail = sentPayloads.find((p) => p.to === email);
    const adminAlert = sentPayloads.find((p) => p.to === 'alanpkmorais@gmail.com');

    expect(pinMail).toBeDefined();
    expect(adminAlert).toBeDefined();
    expect(adminAlert.subject).toContain('Acesso PIN');
    expect(adminAlert.html).toContain('Juliana Costa');
    expect(adminAlert.html).toContain(email);

    // An already-registered passenger requesting a PIN must receive only their PIN email, not an admin signup alert
    sentPayloads.length = 0;
    const existingEmail = `existing.pin.${Date.now()}@teste.vaicar.app`;
    await savePassengerProfile({
      uid: `pass-existing-${Date.now()}`,
      name: 'Passageiro Já Cadastrado',
      email: existingEmail,
      whatsapp: '+5512996665544',
      photoUrl: VALID_PHOTO,
      termsAccepted: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const existingRes = await request(app)
      .post('/api/v1/passengers/auth')
      .send({ email: existingEmail });

    expect(existingRes.status).toBe(200);
    expect(existingRes.body.codeSent).toBe(true);
    expect(sentPayloads.find((p) => p.to === existingEmail)).toBeDefined();
    expect(sentPayloads.find((p) => p.to === 'alanpkmorais@gmail.com')).toBeUndefined();
  });

  it('supports multiple admin recipients via ADMIN_NOTIFICATION_EMAILS', async () => {
    process.env.APPS_SCRIPT_URL = MOCK_SCRIPT_URL;
    process.env.ADMIN_NOTIFICATION_EMAILS = 'alanpkmorais@gmail.com, vaicar@alansmsolutions.com';

    const sentPayloads: any[] = [];
    vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, options: any) => {
      sentPayloads.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ status: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const unique = Date.now();
    const res = await request(app)
      .post('/api/v1/auth/register-passenger')
      .send({
        uid: `pass-multi-${unique}`,
        name: 'Lucas Ferreira',
        whatsapp: '+5512992223344',
        email: `lucas.${unique}@teste.vaicar.app`,
        photoUrl: VALID_PHOTO,
        termsAccepted: true,
      });

    expect(res.status).toBe(201);
    const recipients = sentPayloads.map((p) => p.to);
    expect(recipients).toContain('alanpkmorais@gmail.com');
    expect(recipients).toContain('vaicar@alansmsolutions.com');
  });

  it('decouples admin notification failures so registrations still succeed with 201 and save profiles', async () => {
    process.env.APPS_SCRIPT_URL = MOCK_SCRIPT_URL;
    delete process.env.ADMIN_NOTIFICATION_EMAILS;

    vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, options: any) => {
      const payload = JSON.parse(options.body);
      if (payload.to === 'alanpkmorais@gmail.com') {
        return new Response('Apps Script temporary failure', { status: 500 });
      }
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    });

    const unique = Date.now();
    const driverUid = `drv-fail-${unique}`;
    const passengerUid = `pass-fail-${unique}`;

    const driverRes = await request(app)
      .post('/api/v1/auth/register-driver')
      .send({
        uid: driverUid,
        name: 'Rafael Oliveira',
        cpf: '39053344705',
        birthDate: '1991-02-20',
        whatsapp: '+5512994445566',
        email: `rafael.${unique}@teste.vaicar.app`,
        photoUrl: VALID_PHOTO,
        professionalCategory: 'Motorista Particular',
        cnhNumber: '98765432100',
        vehicle: {
          type: 'car',
          brand: 'Fiat',
          model: 'Argo',
          year: 2022,
          color: 'Preto',
          plate: 'ARG9C22',
        },
        operatingZones: ['Centro'],
      });

    expect(driverRes.status).toBe(201);
    expect(driverRes.body.data.emailStatus).toBe('SENT');
    expect(await getDriverProfile(driverUid)).toBeTruthy();

    const passengerRes = await request(app)
      .post('/api/v1/auth/register-passenger')
      .send({
        uid: passengerUid,
        name: 'Ana Paula Souza',
        whatsapp: '+5512995556677',
        email: `anapaula.${unique}@teste.vaicar.app`,
        photoUrl: VALID_PHOTO,
        termsAccepted: true,
      });

    expect(passengerRes.status).toBe(201);
    expect(passengerRes.body.data.emailStatus).toBe('SENT');
    expect(await getPassengerProfile(passengerUid)).toBeTruthy();

    // Failed admin notifications are still recorded in emailLogs for admin diagnostics
    const failedAdminLogs = emailLogs.filter(
      (l) => l.to === 'alanpkmorais@gmail.com' && l.status === 'FAILED'
    );
    expect(failedAdminLogs.length).toBeGreaterThanOrEqual(2);
  });
});
