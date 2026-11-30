import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../api/src/server.js';
import {
  savePassengerProfile,
  saveDriverProfile,
  savePendingPin,
} from '../api/src/services/firestore.js';

describe('VaiCar — Legacy / Old Account Authentication & Migration Suite', () => {
  const runId = `legacy-${Date.now()}`;
  const oldPassUid = `old-pass-${runId}`;
  const oldPassEmail = `pass.antigo.${runId}@teste.vaicar.app`;
  const oldPassPhone = '12997771122';

  const oldDrvUid = `old-drv-${runId}`;
  const oldDrvEmail = `drv.antigo.${runId}@teste.vaicar.app`;
  const oldDrvPhone = '12996663344';

  it('authenticates a legacy passenger (without users doc or password) using WhatsApp + PIN and restores /auth/me', async () => {
    await savePassengerProfile({
      uid: oldPassUid,
      name: 'Maria Passageira Antiga',
      email: oldPassEmail,
      whatsapp: oldPassPhone,
      termsAccepted: true,
      totalRides: 14,
      referralCode: `MARIA${runId.slice(-4).toUpperCase()}`,
      referralCreditBalance: 15,
      rating: 4.9,
      createdAt: '2025-06-01T10:00:00.000Z',
      updatedAt: '2025-06-01T10:00:00.000Z',
    });

    // 1. Check account detects legacy passenger needing migration
    const checkRes = await request(app)
      .post('/api/v1/auth/check-account')
      .send({ email: oldPassEmail });
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.data.existsInFirestore).toBe(true);
    expect(checkRes.body.data.needsMigration).toBe(true);
    expect(checkRes.body.data.role).toBe('passenger');

    // 2. Authenticate directly via WhatsApp + 6-digit PIN (without password)
    await savePendingPin(oldPassEmail, '482910', 15);
    const pinAuthRes = await request(app)
      .post('/api/v1/passengers/auth')
      .send({ phone: '(12) 99777-1122', verificationCode: '482910' });

    expect(pinAuthRes.status).toBe(200);
    expect(pinAuthRes.body.success).toBe(true);
    expect(typeof pinAuthRes.body.token).toBe('string');
    expect(pinAuthRes.body.passenger.name).toBe('Maria Passageira Antiga');
    expect(pinAuthRes.body.passenger.totalRides).toBe(14);

    // 3. Verify server JWT works on /api/v1/auth/me
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${pinAuthRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.passenger.uid).toBe(oldPassUid);
    expect(meRes.body.data.passenger.referralCreditBalance).toBe(15);
  });

  it('authenticates an approved legacy driver via WhatsApp + PIN and preserves APPROVED status & vehicle', async () => {
    await saveDriverProfile({
      uid: oldDrvUid,
      name: 'Carlos Motorista Antigo',
      email: oldDrvEmail,
      whatsapp: oldDrvPhone,
      status: 'APPROVED',
      isOnline: false,
      subscriptionPlan: 'monthly_100',
      professionalCategory: 'Motorista com EAR / Autônomo',
      cnhNumber: '98765432100',
      cpf: '34776327880',
      birthDate: '1985-04-12',
      vehicle: {
        type: 'car',
        brand: 'Chevrolet',
        model: 'Onix',
        year: 2022,
        color: 'Branco',
        plate: 'SSB2E26',
      },
      operatingZones: ['Centro & Porto Grande', 'Maresias & Paúba'],
      completedRidesCount: 82,
      rating: 4.95,
      createdAt: '2025-05-10T09:00:00.000Z',
      updatedAt: '2025-05-10T09:00:00.000Z',
    });

    // 1. Check account detects legacy driver needing migration
    const checkRes = await request(app)
      .post('/api/v1/auth/check-account')
      .send({ email: oldDrvEmail });
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.data.existsInFirestore).toBe(true);
    expect(checkRes.body.data.needsMigration).toBe(true);
    expect(checkRes.body.data.role).toBe('driver');

    // 2. Authenticate directly via WhatsApp + PIN
    await savePendingPin(oldDrvEmail, '739154', 15);
    const pinAuthRes = await request(app)
      .post('/api/v1/drivers/auth')
      .send({ phone: oldDrvPhone, verificationCode: '739154' });

    expect(pinAuthRes.status).toBe(200);
    expect(pinAuthRes.body.success).toBe(true);
    expect(typeof pinAuthRes.body.token).toBe('string');
    expect(pinAuthRes.body.driver.status).toBe('APPROVED');
    expect(pinAuthRes.body.driver.completedRidesCount).toBe(82);

    // 3. Verify server JWT works on /api/v1/auth/me
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${pinAuthRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.driver.uid).toBe(oldDrvUid);
    expect(meRes.body.data.driver.status).toBe('APPROVED');
  });

  it('completes PIN migration flow (/migrate-account -> /login -> /me) preserving legacy history', async () => {
    await savePendingPin(oldDrvEmail, '551199', 15);

    const migRes = await request(app)
      .post('/api/v1/auth/migrate-account')
      .send({ email: oldDrvEmail, pin: '551199', password: 'NovaSenhaSegura2026' });

    expect(migRes.status).toBe(200);
    expect(migRes.body.success).toBe(true);
    expect(migRes.body.data.role).toBe('driver');

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: oldDrvEmail, password: 'NovaSenhaSegura2026' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
    expect(typeof loginRes.body.token).toBe('string');
    expect(loginRes.body.driver.status).toBe('APPROVED');
    expect(loginRes.body.driver.completedRidesCount).toBe(82);
  });
});
