import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../api/src/server.js';
import {
  saveDriverProfile,
  savePassengerProfile,
  getDriverProfile,
  getPlatformPricing,
  updatePlatformPricing,
} from '../api/src/services/firestore.js';
import { DriverProfile, PassengerProfile, PlatformPricingSettings } from '../shared/src/types.js';

const PICKUP_ORIGIN = {
  address: 'Centro Histórico, São Sebastião - SP',
  lat: -23.8055,
  lng: -45.4011,
};

const MARESIAS_DEST = {
  address: 'Praia de Maresias, São Sebastião - SP',
  lat: -23.7915,
  lng: -45.5683,
};

const SHORT_DEST = {
  address: 'Rua da Praia, 120 - Centro, São Sebastião - SP',
  lat: -23.8065,
  lng: -45.4021,
};

const LOC_AT_PICKUP = { lat: PICKUP_ORIGIN.lat, lng: PICKUP_ORIGIN.lng };
const LOC_2KM_AWAY = { lat: PICKUP_ORIGIN.lat + 0.017986, lng: PICKUP_ORIGIN.lng };

function freshLoc(coords: { lat: number; lng: number }) {
  return { lat: coords.lat, lng: coords.lng, updatedAt: new Date().toISOString() };
}

function makeDriver(uid: string, overrides: Partial<DriverProfile> = {}): DriverProfile {
  const now = new Date().toISOString();
  return {
    uid,
    name: `Motorista ${uid}`,
    cpf: '52998224725',
    birthDate: '1988-04-12',
    email: `${uid}@teste.vaicar.app`,
    whatsapp: '+5512991112233',
    photoUrl: 'https://storage.googleapis.com/vaicar/driver.jpg',
    professionalCategory: 'Motorista EAR',
    cnhNumber: '11223344556',
    servicesOffered: ['ride'],
    isCourier: false,
    subscriptionPlan: 'monthly_100',
    vehicle: {
      type: 'car',
      brand: 'Toyota',
      model: 'Corolla',
      year: 2023,
      color: 'Prata',
      plate: 'DRV2A26',
    },
    operatingZones: ['Centro', 'Maresias'],
    status: 'APPROVED',
    isOnline: true,
    currentLocation: freshLoc(LOC_AT_PICKUP),
    rating: 5.0,
    completedRidesCount: 15,
    pixKey: '12991112233',
    pixKeyType: 'PHONE',
    pixName: `Motorista ${uid}`,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makePassenger(uid: string, overrides: Partial<PassengerProfile> = {}): PassengerProfile {
  const now = new Date().toISOString();
  return {
    uid,
    name: `Passageiro ${uid}`,
    email: `${uid}@teste.vaicar.app`,
    whatsapp: '+5512998887766',
    photoUrl: 'https://storage.googleapis.com/vaicar/passenger.jpg',
    termsAccepted: true,
    rating: 5.0,
    totalRides: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('VaiCar Backend — Driver Pricing Settings (Preços e Tarifas) Suite', () => {
  let originalPricing: PlatformPricingSettings;
  const suffix = Date.now();
  const driverAUid = `dp-driver-a-${suffix}`;
  const driverAEmail = `${driverAUid}@teste.vaicar.app`;
  const driverAToken = `${driverAUid}:${driverAEmail}`;

  const driverBUid = `dp-driver-b-${suffix}`;
  const driverBEmail = `${driverBUid}@teste.vaicar.app`;
  const driverBToken = `${driverBUid}:${driverBEmail}`;

  const passUid = `dp-pass-${suffix}`;
  const passEmail = `${passUid}@teste.vaicar.app`;
  const passToken = `${passUid}:${passEmail}`;

  beforeAll(async () => {
    originalPricing = await getPlatformPricing();
    await saveDriverProfile(makeDriver(driverAUid, { email: driverAEmail, isOnline: false }));
    await saveDriverProfile(makeDriver(driverBUid, { email: driverBEmail, isOnline: false }));
    await savePassengerProfile(makePassenger(passUid, { email: passEmail }));
  });

  afterAll(async () => {
    await updatePlatformPricing(originalPricing);
    await saveDriverProfile(makeDriver(driverAUid, { email: driverAEmail, isOnline: false }));
    await saveDriverProfile(makeDriver(driverBUid, { email: driverBEmail, isOnline: false }));
  });

  beforeEach(async () => {
    await updatePlatformPricing({
      baseFare: 10.00,
      perKmRate: 1.00,
      perMinuteRate: 0.25,
      minimumFare: 10.00,
      nightSurchargeMultiplier: 1.20,
      deliveryMinimumFee: 10.00,
      deliveryPerKmRate: 2.00,
      deliveryWaitingPerMinuteRate: 0.50,
      pickupFeeEnabled: true,
      pickupBaseFee: 0,
      pickupPerKmRate: 0,
      pickupPerMinuteRate: 0,
      pickupFreeDistanceKm: 0,
      pickupMinFee: 0,
      pickupMaxFee: null,
    });
  });

  it('1. Driver can retrieve their existing pricing and platform floor (unauthenticated & passenger rejected)', async () => {
    const unauth = await request(app).get('/api/v1/drivers/pricing');
    expect(unauth.status).toBe(401);

    const asPass = await request(app)
      .get('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${passToken}`);
    expect(asPass.status).toBe(403);

    const res = await request(app)
      .get('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.customPricing.minimumFare).toBe(10.00);
    expect(res.body.data.customPricing.perKmRate).toBe(1.00);
    expect(res.body.data.customPricing.perMinuteRate).toBe(0.25);
    expect(res.body.data.customPricing.allowFixedRoutes).toBe(false);
    expect(res.body.data.customPricing.fixedRoutes).toEqual([]);
    expect(res.body.data.platformFloor.minimumFare).toBe(10.00);
    expect(res.body.data.platformFloor.perKmRate).toBe(1.00);
  });

  it('2, 3, 4 & 5. Driver can update price/km, minimum fare, per-minute rate, and manage fixed routes without silent overwrite', async () => {
    // Save full pricing with fixed routes
    const put1 = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        minimumFare: 18.00,
        perKmRate: 3.50,
        perMinuteRate: 0.45,
        allowFixedRoutes: true,
        fixedRoutes: [
          {
            originZone: 'Centro',
            destinationZone: 'Maresias',
            price: 85.00,
          },
          {
            id: 'fr-custom-2',
            name: 'Centro → Boiçucanga',
            originZone: 'Centro',
            destinationZone: 'Boiçucanga',
            price: 95.00,
          },
        ],
      });

    expect(put1.status).toBe(200);
    expect(put1.body.data.customPricing.minimumFare).toBe(18.00);
    expect(put1.body.data.customPricing.perKmRate).toBe(3.50);
    expect(put1.body.data.customPricing.perMinuteRate).toBe(0.45);
    expect(put1.body.data.customPricing.allowFixedRoutes).toBe(true);
    expect(put1.body.data.customPricing.fixedRoutes).toHaveLength(2);
    expect(put1.body.data.customPricing.fixedRoutes[0].name).toBe('Centro → Maresias');
    expect(put1.body.data.customPricing.fixedRoutes[0].price).toBe(85.00);

    // Partial update of perKmRate alone MUST NOT silently wipe existing fixed routes
    const put2 = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        perKmRate: 4.00,
      });
    expect(put2.status).toBe(200);
    expect(put2.body.data.customPricing.perKmRate).toBe(4.00);
    expect(put2.body.data.customPricing.minimumFare).toBe(18.00);
    expect(put2.body.data.customPricing.perMinuteRate).toBe(0.45);
    expect(put2.body.data.customPricing.allowFixedRoutes).toBe(true);
    expect(put2.body.data.customPricing.fixedRoutes).toHaveLength(2);

    // Update fixed routes explicitly (edit one, remove one)
    const put3 = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        minimumFare: 18.00,
        perKmRate: 4.00,
        perMinuteRate: 0.45,
        allowFixedRoutes: true,
        fixedRoutes: [
          {
            id: put1.body.data.customPricing.fixedRoutes[0].id,
            name: 'Centro → Maresias',
            originZone: 'Centro',
            destinationZone: 'Maresias',
            price: 90.00,
          },
        ],
      });
    expect(put3.status).toBe(200);
    expect(put3.body.data.customPricing.fixedRoutes).toHaveLength(1);
    expect(put3.body.data.customPricing.fixedRoutes[0].price).toBe(90.00);
  });

  it('6. Rejects invalid, negative, non-numeric, and below-floor prices', async () => {
    const cases = [
      { minimumFare: -5, perKmRate: 2.00 },
      { minimumFare: 5.00, perKmRate: 2.00 }, // below R$ 10 floor
      { minimumFare: '', perKmRate: 2.00 },
      { minimumFare: 15.00, perKmRate: -1 },
      { minimumFare: 15.00, perKmRate: 0.50 }, // below R$ 1/km floor
      { minimumFare: 15.00, perKmRate: 'abc' },
      { minimumFare: 15.00, perKmRate: 2.00, perMinuteRate: -0.10 },
      {
        minimumFare: 15.00,
        perKmRate: 2.00,
        allowFixedRoutes: true,
        fixedRoutes: [{ originZone: 'Centro', destinationZone: 'Maresias', price: 5.00 }], // below floor
      },
      {
        minimumFare: 15.00,
        perKmRate: 2.00,
        allowFixedRoutes: true,
        fixedRoutes: [{ originZone: '', destinationZone: '', name: '', price: 40.00 }], // missing route name/zones
      },
    ];

    for (const payload of cases) {
      const res = await request(app)
        .put('/api/v1/drivers/pricing')
        .set('Authorization', `Bearer ${driverAToken}`)
        .send(payload);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }
  });

  it('7. Driver cannot modify another driver\'s pricing configuration', async () => {
    // Driver B sets own pricing first
    await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverBToken}`)
      .send({ minimumFare: 22.00, perKmRate: 3.00, perMinuteRate: 0.30, allowFixedRoutes: false, fixedRoutes: [] });

    // Driver A attempts to pass Driver B's driverId/uid in body -> 403 FORBIDDEN
    const tamperRes = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        driverId: driverBUid,
        minimumFare: 99.00,
        perKmRate: 15.00,
      });
    expect(tamperRes.status).toBe(403);

    // Driver B's saved pricing remains completely unchanged
    const verifyB = await request(app)
      .get('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverBToken}`);
    expect(verifyB.status).toBe(200);
    expect(verifyB.body.data.customPricing.minimumFare).toBe(22.00);
    expect(verifyB.body.data.customPricing.perKmRate).toBe(3.00);
  });

  it('8. Saved values persist after re-authentication (logout / login)', async () => {
    const saveRes = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        minimumFare: 19.50,
        perKmRate: 3.25,
        perMinuteRate: 0.40,
        allowFixedRoutes: true,
        fixedRoutes: [
          { id: 'fr-persist-1', name: 'Centro → Maresias', originZone: 'Centro', destinationZone: 'Maresias', price: 88.00 },
        ],
      });
    expect(saveRes.status).toBe(200);

    // Simulate logout + fresh login via /api/v1/drivers/auth (password in test harness)
    const loginRes = await request(app)
      .post('/api/v1/drivers/auth')
      .send({ email: driverAEmail, password: 'ValidPassword123' });
    expect(loginRes.status).toBe(200);
    const freshJwt = loginRes.body.token as string;
    expect(freshJwt).toBeTruthy();

    // Reload pricing with newly issued JWT
    const reloadRes = await request(app)
      .get('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${freshJwt}`);
    expect(reloadRes.status).toBe(200);
    expect(reloadRes.body.data.customPricing.minimumFare).toBe(19.50);
    expect(reloadRes.body.data.customPricing.perKmRate).toBe(3.25);
    expect(reloadRes.body.data.customPricing.perMinuteRate).toBe(0.40);
    expect(reloadRes.body.data.customPricing.allowFixedRoutes).toBe(true);
    expect(reloadRes.body.data.customPricing.fixedRoutes).toHaveLength(1);
    expect(reloadRes.body.data.customPricing.fixedRoutes[0].price).toBe(88.00);
  });

  it('9, 10, 11 & 12. Ride estimates use saved pricing, respect minimum fare, apply fixed routes, and keep pickup fee separate without double counting', async () => {
    await updatePlatformPricing({
      baseFare: 10.00,
      perKmRate: 1.00,
      perMinuteRate: 0.25,
      minimumFare: 10.00,
      pickupFeeEnabled: true,
      pickupBaseFee: 1.50,
      pickupPerKmRate: 1.25,
      pickupPerMinuteRate: 0,
    });

    // Position Driver A 2 km away (pickupFee = 1.50 + 2.0 * 1.25 = 4.00)
    const drvA = (await getDriverProfile(driverAUid))!;
    await saveDriverProfile({
      ...drvA,
      isOnline: true,
      currentLocation: freshLoc(LOC_2KM_AWAY),
    });

    // Configure Driver A: minimumFare = 25.00, perKmRate = 3.00, perMinuteRate = 0.50, fixedRoutes disabled first
    await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({
        minimumFare: 25.00,
        perKmRate: 3.00,
        perMinuteRate: 0.50,
        allowFixedRoutes: false,
        fixedRoutes: [
          { id: 'fr-cm', name: 'Centro → Maresias', originZone: 'Centro', destinationZone: 'Maresias', price: 92.00 },
        ],
      });

    // A. Standard trip (Centro -> Maresias: 17.1 km, 43 min)
    // tripFare = 10.00 + (17.1 * 3.00) + (43 * 0.50) = 10.00 + 51.30 + 21.50 = 82.80
    // pickupFee = 4.00 (separate, NOT using driver's 3.00/km trip rate!)
    // passengerTotal = 86.80, driverTotalEntitlement = 86.80
    const estLong = await request(app)
      .post('/api/v1/rides/estimate')
      .set('Authorization', `Bearer ${passToken}`)
      .send({ origin: PICKUP_ORIGIN, destination: MARESIAS_DEST, serviceType: 'ride' });
    expect(estLong.status).toBe(200);
    const optLong = estLong.body.data.availableDrivers.find((d: any) => d.driverId === driverAUid);
    expect(optLong.isFixedRoute).toBe(false);
    expect(optLong.tripFareAmount).toBe(82.80);
    expect(optLong.pickupFee).toBe(4.00);
    expect(optLong.fareAmount).toBe(86.80);
    expect(optLong.driverTotalEntitlement).toBe(86.80);

    // B. Short trip respects driver's R$ 25.00 minimum fare + separate R$ 4.00 pickup fee = R$ 29.00
    const estShort = await request(app)
      .post('/api/v1/rides/estimate')
      .set('Authorization', `Bearer ${passToken}`)
      .send({ origin: PICKUP_ORIGIN, destination: SHORT_DEST, serviceType: 'ride' });
    expect(estShort.status).toBe(200);
    const optShort = estShort.body.data.availableDrivers.find((d: any) => d.driverId === driverAUid);
    expect(optShort.tripFareAmount).toBe(25.00);
    expect(optShort.pickupFee).toBe(4.00);
    expect(optShort.fareAmount).toBe(29.00);
    expect(optShort.driverTotalEntitlement).toBe(29.00);

    // C. Enable fixed routes -> Centro -> Maresias uses R$ 92.00 fixed price + separate R$ 4.00 pickup fee = R$ 96.00
    await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${driverAToken}`)
      .send({ allowFixedRoutes: true });

    const estFixed = await request(app)
      .post('/api/v1/rides/estimate')
      .set('Authorization', `Bearer ${passToken}`)
      .send({ origin: PICKUP_ORIGIN, destination: MARESIAS_DEST, serviceType: 'ride' });
    expect(estFixed.status).toBe(200);
    const optFixed = estFixed.body.data.availableDrivers.find((d: any) => d.driverId === driverAUid);
    expect(optFixed.isFixedRoute).toBe(true);
    expect(optFixed.fixedRouteName).toBe('Centro → Maresias');
    expect(optFixed.tripFareAmount).toBe(92.00);
    expect(optFixed.pickupFee).toBe(4.00);
    expect(optFixed.fareAmount).toBe(96.00);
    expect(optFixed.driverTotalEntitlement).toBe(96.00);

    // D. Request ride with requestedDriverId -> exact fare preserved without double counting
    const reqFixed = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${passToken}`)
      .send({
        origin: PICKUP_ORIGIN,
        destination: MARESIAS_DEST,
        paymentMethod: 'PIX',
        requestedDriverId: driverAUid,
      });
    expect(reqFixed.status).toBe(201);
    expect(reqFixed.body.data.tripFareAmount).toBe(92.00);
    expect(reqFixed.body.data.pickupFee).toBe(4.00);
    expect(reqFixed.body.data.fareAmount).toBe(96.00);
    expect(reqFixed.body.data.driverTotalEntitlement).toBe(96.00);

    // Clean up ride & driver online state
    await request(app)
      .post(`/api/v1/rides/${reqFixed.body.data.id}/cancel`)
      .set('Authorization', `Bearer ${passToken}`)
      .send({ reason: 'Cleanup' });
    await saveDriverProfile({ ...drvA, isOnline: false });
  });

  it('14. Updating driver ride pricing does not alter delivery pricing', async () => {
    const courierUid = `dp-courier-${suffix}`;
    const courierEmail = `${courierUid}@teste.vaicar.app`;
    const courierToken = `${courierUid}:${courierEmail}`;

    await saveDriverProfile(makeDriver(courierUid, {
      email: courierEmail,
      isCourier: true,
      servicesOffered: ['ride', 'delivery'],
      isOnline: true,
      currentLocation: freshLoc(LOC_AT_PICKUP),
      customDeliveryPricing: {
        minimumDeliveryFee: 14.00,
        perKmRate: 2.50,
        waitingPerMinuteRate: 0.60,
      },
    }));

    // Update ONLY ride pricing
    const putRes = await request(app)
      .put('/api/v1/drivers/pricing')
      .set('Authorization', `Bearer ${courierToken}`)
      .send({ minimumFare: 30.00, perKmRate: 6.00, perMinuteRate: 0.80 });
    expect(putRes.status).toBe(200);
    expect(putRes.body.data.customDeliveryPricing.minimumDeliveryFee).toBe(14.00);
    expect(putRes.body.data.customDeliveryPricing.perKmRate).toBe(2.50);

    // Delivery estimate still uses delivery pricing (14.00 + 17.1 * 2.50 = 56.75), completely unaffected by ride pricing
    const delivEst = await request(app)
      .post('/api/v1/rides/estimate')
      .set('Authorization', `Bearer ${passToken}`)
      .send({ origin: PICKUP_ORIGIN, destination: MARESIAS_DEST, serviceType: 'delivery' });
    expect(delivEst.status).toBe(200);
    const opt = delivEst.body.data.availableDrivers.find((d: any) => d.driverId === courierUid);
    expect(opt).toBeDefined();
    expect(opt.fareAmount).toBe(56.75);

    await saveDriverProfile(makeDriver(courierUid, { email: courierEmail, isOnline: false }));
  });
});
