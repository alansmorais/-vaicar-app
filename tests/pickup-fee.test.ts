import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../api/src/server.js';
import {
  saveDriverProfile,
  savePassengerProfile,
  saveRide,
  saveReceipt,
  getRide,
  getReceipt,
  getPlatformPricing,
  updatePlatformPricing,
  getActivePendingOfferForDriver,
  saveRideOffer,
} from '../api/src/services/firestore.js';
import {
  calculatePickupFeeForDriver,
  calculatePlatformCommission,
  composeRidePricingBreakdown,
  resolvePickupPricingParameters,
  round2,
} from '../api/src/services/pickupFee.js';
import {
  dispatchNextCandidate,
  acceptOffer,
  declineOffer,
} from '../api/src/services/dispatch.js';
import { DriverProfile, PassengerProfile, PlatformPricingSettings, Ride, Receipt } from '../shared/src/types.js';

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

// Exact northward latitude offsets (~111.195 km/deg) from PICKUP_ORIGIN
const LOC_AT_PICKUP = { lat: PICKUP_ORIGIN.lat, lng: PICKUP_ORIGIN.lng };
const LOC_20M_AWAY = { lat: PICKUP_ORIGIN.lat + 0.00018, lng: PICKUP_ORIGIN.lng }; // ~20 meters (< 50 m threshold)
const LOC_2KM_AWAY = { lat: PICKUP_ORIGIN.lat + 0.017986, lng: PICKUP_ORIGIN.lng }; // 2.0 km
const LOC_5KM_AWAY = { lat: PICKUP_ORIGIN.lat + 0.044966, lng: PICKUP_ORIGIN.lng }; // 5.0 km

function freshLocation(coords: { lat: number; lng: number }) {
  return {
    lat: coords.lat,
    lng: coords.lng,
    updatedAt: new Date().toISOString(),
  };
}

function staleLocation(coords: { lat: number; lng: number }, ageMs = 120_000) {
  return {
    lat: coords.lat,
    lng: coords.lng,
    updatedAt: new Date(Date.now() - ageMs).toISOString(),
  };
}

function makeDriver(overrides: Partial<DriverProfile> & { uid: string; email: string }): DriverProfile {
  const now = new Date().toISOString();
  return {
    name: 'Motorista Pickup Test',
    cpf: '52998224725',
    birthDate: '1989-05-10',
    whatsapp: '+5512991112233',
    photoUrl: 'https://storage.googleapis.com/vaicar/driver.jpg',
    professionalCategory: 'Motorista EAR',
    cnhNumber: '12345678900',
    servicesOffered: ['ride'],
    isCourier: false,
    subscriptionPlan: 'monthly_100',
    vehicle: {
      type: 'car',
      brand: 'Chevrolet',
      model: 'Onix',
      year: 2023,
      color: 'Prata',
      plate: 'PKP2E26',
    },
    operatingZones: ['Centro', 'Maresias'],
    status: 'APPROVED',
    isOnline: true,
    currentLocation: freshLocation(LOC_AT_PICKUP),
    rating: 5.0,
    completedRidesCount: 10,
    pixKey: '12991112233',
    pixKeyType: 'PHONE',
    pixName: 'Motorista Pickup Test',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makePassenger(overrides: Partial<PassengerProfile> & { uid: string; email: string }): PassengerProfile {
  const now = new Date().toISOString();
  return {
    name: 'Passageiro Pickup Test',
    whatsapp: '+5512998887766',
    photoUrl: 'https://storage.googleapis.com/vaicar/passenger.jpg',
    termsAccepted: true,
    hasCriminalRecordCheck: false,
    criminalRecordStatus: 'NONE',
    referralDiscountAvailable: false,
    referralCreditBalance: 0,
    referralCreditRedeemed: 0,
    totalRides: 1,
    rating: 5.0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('VaiCar Backend — Driver Pickup / Displacement Fee Suite (All 14 Scenarios)', () => {
  const adminToken = 'pickup-admin-01:admin@vaicar.app';
  let originalPricing: PlatformPricingSettings;

  beforeAll(async () => {
    originalPricing = await getPlatformPricing();
  });

  afterAll(async () => {
    await updatePlatformPricing(originalPricing);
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

  describe('Configuration & Admin Validation', () => {
    it('defaults safely to zero commercial pickup rates until explicitly configured', async () => {
      const pricing = await getPlatformPricing();
      const params = resolvePickupPricingParameters(pricing);
      expect(params.pickupBaseFee).toBe(0);
      expect(params.pickupPerKmRate).toBe(0);
      expect(params.pickupPerMinuteRate).toBe(0);
      expect(params.pickupMinFee).toBe(0);
      expect(params.pickupMaxFee).toBeNull();
    });

    it('allows admin to configure pickup pricing parameters via PATCH /api/v1/admin/pricing and validates bounds', async () => {
      const badNeg = await request(app)
        .patch('/api/v1/admin/pricing')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ pickupPerKmRate: -1 });
      expect(badNeg.status).toBe(400);

      const badBounds = await request(app)
        .patch('/api/v1/admin/pricing')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ pickupMinFee: 10.00, pickupMaxFee: 5.00 });
      expect(badBounds.status).toBe(400);

      const okRes = await request(app)
        .patch('/api/v1/admin/pricing')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          pickupFeeEnabled: true,
          pickupBaseFee: 1.50,
          pickupPerKmRate: 1.25,
          pickupPerMinuteRate: 0.20,
          pickupFreeDistanceKm: 0,
          pickupMinFee: 2.00,
          pickupMaxFee: 15.00,
        });
      expect(okRes.status).toBe(200);
      expect(okRes.body.data.pickupBaseFee).toBe(1.50);
      expect(okRes.body.data.pickupPerKmRate).toBe(1.25);
      expect(okRes.body.data.pickupPerMinuteRate).toBe(0.20);
      expect(okRes.body.data.pickupMinFee).toBe(2.00);
      expect(okRes.body.data.pickupMaxFee).toBe(15.00);
    });
  });

  describe('1. Driver located at passenger pickup: no incorrect distance charge', () => {
    it('charges R$ 0.00 when driver is at exact pickup coordinates or within 50m GPS jitter', () => {
      const pricing: Partial<PlatformPricingSettings> = {
        pickupFeeEnabled: true,
        pickupBaseFee: 2.00,
        pickupPerKmRate: 1.50,
        pickupPerMinuteRate: 0.25,
        pickupMinFee: 3.00,
        pickupMaxFee: 20.00,
      };

      const atOrigin = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_AT_PICKUP) },
        PICKUP_ORIGIN,
        pricing
      );
      expect(atOrigin.gpsValid).toBe(true);
      expect(atOrigin.pickupDistanceKm).toBe(0);
      expect(atOrigin.pickupDurationMinutes).toBe(0);
      expect(atOrigin.pickupFee).toBe(0);
      expect(atOrigin.pickupFeeApplied).toBe(false);

      const microDrift = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_20M_AWAY) },
        PICKUP_ORIGIN,
        pricing
      );
      expect(microDrift.gpsValid).toBe(true);
      expect(microDrift.pickupDistanceKm).toBe(0);
      expect(microDrift.pickupDurationMinutes).toBe(0);
      expect(microDrift.pickupFee).toBe(0);
      expect(microDrift.pickupFeeApplied).toBe(false);
    });
  });

  describe('2 & 3. Driver located 2 km away vs 5 km away: independent per-driver pickup fee', () => {
    it('calculates exact pickup fee for 2 km away and higher pickup fee for 5 km away in /estimate and /search/drivers', async () => {
      await updatePlatformPricing({
        pickupFeeEnabled: true,
        pickupBaseFee: 1.50,
        pickupPerKmRate: 1.25,
        pickupPerMinuteRate: 0,
        pickupMinFee: 0,
        pickupMaxFee: null,
      });

      const passUid = `pf-pass-2vs5-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const drvAtPickupUid = `pf-drv-0km-${Date.now()}`;
      const drv2kmUid = `pf-drv-2km-${Date.now()}`;
      const drv5kmUid = `pf-drv-5km-${Date.now()}`;

      await saveDriverProfile(makeDriver({
        uid: drvAtPickupUid,
        email: `${drvAtPickupUid}@teste.vaicar.app`,
        name: 'Motorista No Local (0 km)',
        currentLocation: freshLocation(LOC_AT_PICKUP),
      }));
      await saveDriverProfile(makeDriver({
        uid: drv2kmUid,
        email: `${drv2kmUid}@teste.vaicar.app`,
        name: 'Motorista 2 km',
        currentLocation: freshLocation(LOC_2KM_AWAY),
      }));
      await saveDriverProfile(makeDriver({
        uid: drv5kmUid,
        email: `${drv5kmUid}@teste.vaicar.app`,
        name: 'Motorista 5 km',
        currentLocation: freshLocation(LOC_5KM_AWAY),
      }));

      const estRes = await request(app)
        .post('/api/v1/rides/estimate')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          serviceType: 'ride',
        });

      expect(estRes.status).toBe(200);
      const options = estRes.body.data.availableDrivers as any[];

      const opt0 = options.find((d) => d.driverId === drvAtPickupUid);
      const opt2 = options.find((d) => d.driverId === drv2kmUid);
      const opt5 = options.find((d) => d.driverId === drv5kmUid);

      expect(opt0).toBeDefined();
      expect(opt2).toBeDefined();
      expect(opt5).toBeDefined();

      // Base trip fare Centro -> Maresias: 10 + 17.1*1 + 43*0.25 = 37.85
      expect(opt0.tripFareAmount).toBe(37.85);
      expect(opt0.pickupDistanceKm).toBe(0);
      expect(opt0.pickupFee).toBe(0);
      expect(opt0.fareAmount).toBe(37.85);
      expect(opt0.driverTotalEntitlement).toBe(37.85);

      // Driver 2.0 km away: pickupFee = 1.50 + 2.0 * 1.25 = 4.00
      expect(opt2.tripFareAmount).toBe(37.85);
      expect(opt2.pickupDistanceKm).toBe(2);
      expect(opt2.pickupFee).toBe(4.00);
      expect(opt2.pickupFeeApplied).toBe(true);
      expect(opt2.fareAmount).toBe(41.85);
      expect(opt2.driverTotalEntitlement).toBe(41.85);

      // Driver 5.0 km away: pickupFee = 1.50 + 5.0 * 1.25 = 7.75
      expect(opt5.tripFareAmount).toBe(37.85);
      expect(opt5.pickupDistanceKm).toBe(5);
      expect(opt5.pickupFee).toBe(7.75);
      expect(opt5.pickupFeeApplied).toBe(true);
      expect(opt5.fareAmount).toBe(45.60);
      expect(opt5.driverTotalEntitlement).toBe(45.60);
      expect(opt5.pickupFee).toBeGreaterThan(opt2.pickupFee);

      // Verify /api/v1/search/drivers also reflects independent pickup fees
      const searchRes = await request(app)
        .post('/api/v1/search/drivers')
        .send({
          pickupLat: PICKUP_ORIGIN.lat,
          pickupLng: PICKUP_ORIGIN.lng,
          destLat: MARESIAS_DEST.lat,
          destLng: MARESIAS_DEST.lng,
          originAddress: PICKUP_ORIGIN.address,
          destAddress: MARESIAS_DEST.address,
        });
      expect(searchRes.status).toBe(200);
      const s2 = searchRes.body.results.find((d: any) => d.driverId === drv2kmUid);
      const s5 = searchRes.body.results.find((d: any) => d.driverId === drv5kmUid);
      expect(s2.pickupFee).toBe(4.00);
      expect(s2.fare).toBe(41.85);
      expect(s5.pickupFee).toBe(7.75);
      expect(s5.fare).toBe(45.60);

      // Clean up test drivers offline so they don't interfere with later tests
      await saveDriverProfile(makeDriver({ uid: drvAtPickupUid, email: `${drvAtPickupUid}@teste.vaicar.app`, isOnline: false }));
      await saveDriverProfile(makeDriver({ uid: drv2kmUid, email: `${drv2kmUid}@teste.vaicar.app`, isOnline: false }));
      await saveDriverProfile(makeDriver({ uid: drv5kmUid, email: `${drv5kmUid}@teste.vaicar.app`, isOnline: false }));
    });
  });

  describe('4. Pickup duration contribution and min/max limits, if configured', () => {
    it('incorporates pickupDurationMinutes × pickupPerMinuteRate and respects min/max caps and free distance', () => {
      const pricing: Partial<PlatformPricingSettings> = {
        pickupFeeEnabled: true,
        pickupBaseFee: 1.00,
        pickupPerKmRate: 1.50,
        pickupPerMinuteRate: 0.20,
        pickupFreeDistanceKm: 0,
        pickupMinFee: 0,
        pickupMaxFee: null,
      };

      // 2.0 km -> duration = Math.round(2.0 * 2.5) = 5 min
      // pickupFee = 1.00 + (2.0 * 1.50) + (5 * 0.20) = 1.00 + 3.00 + 1.00 = 5.00
      const res2 = calculatePickupFeeForDriver({ currentLocation: freshLocation(LOC_2KM_AWAY) }, PICKUP_ORIGIN, pricing);
      expect(res2.pickupDistanceKm).toBe(2);
      expect(res2.pickupDurationMinutes).toBe(5);
      expect(res2.pickupFee).toBe(5.00);

      // 5.0 km -> duration = Math.round(5.0 * 2.5) = 13 min
      // pickupFee = 1.00 + (5.0 * 1.50) + (13 * 0.20) = 1.00 + 7.50 + 2.60 = 11.10
      const res5 = calculatePickupFeeForDriver({ currentLocation: freshLocation(LOC_5KM_AWAY) }, PICKUP_ORIGIN, pricing);
      expect(res5.pickupDistanceKm).toBe(5);
      expect(res5.pickupDurationMinutes).toBe(13);
      expect(res5.pickupFee).toBe(11.10);

      // Respects pickupMaxFee cap
      const resCapped = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_5KM_AWAY) },
        PICKUP_ORIGIN,
        { ...pricing, pickupMaxFee: 8.50 }
      );
      expect(resCapped.pickupFee).toBe(8.50);

      // Respects pickupMinFee floor when billable displacement > 0
      const resFloor = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_2KM_AWAY) },
        PICKUP_ORIGIN,
        { ...pricing, pickupBaseFee: 0, pickupPerKmRate: 0.50, pickupPerMinuteRate: 0, pickupMinFee: 3.00 }
      );
      expect(resFloor.pickupFee).toBe(3.00);

      // Respects pickupFreeDistanceKm (driver within 2.5 km pays 0)
      const resFree = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_2KM_AWAY) },
        PICKUP_ORIGIN,
        { ...pricing, pickupFreeDistanceKm: 2.5 }
      );
      expect(resFree.pickupFee).toBe(0);
      expect(resFree.pickupFeeApplied).toBe(false);

      // Respects pickupFeeEnabled: false
      const resDisabled = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_5KM_AWAY) },
        PICKUP_ORIGIN,
        { ...pricing, pickupFeeEnabled: false }
      );
      expect(resDisabled.pickupFee).toBe(0);
      expect(resDisabled.pickupFeeApplied).toBe(false);
    });
  });

  describe('5. Missing, invalid, or stale driver GPS falls back safely to R$ 0.00', () => {
    it('never invents a pickup fee when GPS is missing, invalid, (0,0), or stale (> 60s)', async () => {
      const pricing: Partial<PlatformPricingSettings> = {
        pickupFeeEnabled: true,
        pickupBaseFee: 2.00,
        pickupPerKmRate: 1.50,
        pickupPerMinuteRate: 0.25,
      };

      expect(calculatePickupFeeForDriver(null, PICKUP_ORIGIN, pricing).pickupFee).toBe(0);
      expect(calculatePickupFeeForDriver({ currentLocation: undefined }, PICKUP_ORIGIN, pricing).pickupFee).toBe(0);
      expect(
        calculatePickupFeeForDriver(
          { currentLocation: { lat: Number.NaN, lng: -45.4, updatedAt: new Date().toISOString() } },
          PICKUP_ORIGIN,
          pricing
        ).pickupFee
      ).toBe(0);
      expect(
        calculatePickupFeeForDriver(
          { currentLocation: { lat: 0, lng: 0, updatedAt: new Date().toISOString() } },
          PICKUP_ORIGIN,
          pricing
        ).pickupFee
      ).toBe(0);
      expect(
        calculatePickupFeeForDriver(
          { currentLocation: { lat: 999, lng: -45.4, updatedAt: new Date().toISOString() } },
          PICKUP_ORIGIN,
          pricing
        ).pickupFee
      ).toBe(0);

      const staleRes = calculatePickupFeeForDriver(
        { currentLocation: staleLocation(LOC_5KM_AWAY, 120_000) },
        PICKUP_ORIGIN,
        pricing
      );
      expect(staleRes.gpsValid).toBe(false);
      expect(staleRes.pickupFee).toBe(0);
      expect(staleRes.pickupFeeApplied).toBe(false);

      // End-to-end check: requesting a ride with a specific driver who has stale GPS produces pickupFee = 0 (not invented)
      await updatePlatformPricing({
        pickupFeeEnabled: true,
        pickupBaseFee: 2.00,
        pickupPerKmRate: 1.50,
        pickupPerMinuteRate: 0.25,
      });

      const passUid = `pf-pass-stale-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const staleDriverUid = `pf-drv-stale-${Date.now()}`;
      await saveDriverProfile(makeDriver({
        uid: staleDriverUid,
        email: `${staleDriverUid}@teste.vaicar.app`,
        currentLocation: staleLocation(LOC_5KM_AWAY, 180_000),
      }));

      const reqRes = await request(app)
        .post('/api/v1/rides/request')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          paymentMethod: 'PIX',
          requestedDriverId: staleDriverUid,
        });

      expect(reqRes.status).toBe(201);
      expect(reqRes.body.data.pickupFee).toBe(0);
      expect(reqRes.body.data.pickupFeeApplied).toBe(false);
      expect(reqRes.body.data.tripFareAmount).toBe(37.85);
      expect(reqRes.body.data.fareAmount).toBe(37.85);

      await request(app)
        .post(`/api/v1/rides/${reqRes.body.data.id}/cancel`)
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({ reason: 'Cleanup' });
      await saveDriverProfile(makeDriver({ uid: staleDriverUid, email: `${staleDriverUid}@teste.vaicar.app`, isOnline: false }));
    });
  });

  describe('6. Existing fixed-route pricing + separate pickup fee', () => {
    it('preserves fixed route fare and adds pickup fee separately without modifying fixed route price', async () => {
      await updatePlatformPricing({
        pickupFeeEnabled: true,
        pickupBaseFee: 1.50,
        pickupPerKmRate: 1.25,
        pickupPerMinuteRate: 0,
      });

      const passUid = `pf-pass-fixed-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const drvUid = `pf-drv-fixed-${Date.now()}`;
      await saveDriverProfile(makeDriver({
        uid: drvUid,
        email: `${drvUid}@teste.vaicar.app`,
        currentLocation: freshLocation(LOC_2KM_AWAY),
        customPricing: {
          minimumFare: 20.00,
          perKmRate: 5.00,
          perMinuteRate: 0.50,
          allowFixedRoutes: true,
          fixedRoutes: [
            {
              id: 'fr-centro-maresias',
              name: 'Centro → Maresias',
              originZone: 'Centro',
              destinationZone: 'Maresias',
              price: 80.00,
            },
          ],
        },
      }));

      const estRes = await request(app)
        .post('/api/v1/rides/estimate')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({ origin: PICKUP_ORIGIN, destination: MARESIAS_DEST });
      expect(estRes.status).toBe(200);
      const opt = estRes.body.data.availableDrivers.find((d: any) => d.driverId === drvUid);
      expect(opt.isFixedRoute).toBe(true);
      expect(opt.fixedRouteName).toBe('Centro → Maresias');
      expect(opt.tripFareAmount).toBe(80.00);
      expect(opt.pickupFee).toBe(4.00);
      expect(opt.fareAmount).toBe(84.00);
      expect(opt.driverTotalEntitlement).toBe(84.00);

      const reqRes = await request(app)
        .post('/api/v1/rides/request')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          paymentMethod: 'PIX',
          requestedDriverId: drvUid,
        });
      expect(reqRes.status).toBe(201);
      expect(reqRes.body.data.fixedRouteApplied).toBe(true);
      expect(reqRes.body.data.tripFareAmount).toBe(80.00);
      expect(reqRes.body.data.pickupFee).toBe(4.00);
      expect(reqRes.body.data.fareAmount).toBe(84.00);
      expect(reqRes.body.data.driverTotalEntitlement).toBe(84.00);

      await request(app)
        .post(`/api/v1/rides/${reqRes.body.data.id}/cancel`)
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({ reason: 'Cleanup' });
      await saveDriverProfile(makeDriver({ uid: drvUid, email: `${drvUid}@teste.vaicar.app`, isOnline: false }));
    });
  });

  describe('7. Existing minimum fare rules + separate pickup fee', () => {
    it('enforces minimum fare on tripFare first and adds pickup fee separately on top', async () => {
      await updatePlatformPricing({
        baseFare: 5.00,
        perKmRate: 1.00,
        perMinuteRate: 0.25,
        minimumFare: 12.00,
        pickupFeeEnabled: true,
        pickupBaseFee: 1.50,
        pickupPerKmRate: 1.25,
        pickupPerMinuteRate: 0,
      });

      const passUid = `pf-pass-minfare-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const drvUid = `pf-drv-minfare-${Date.now()}`;
      await saveDriverProfile(makeDriver({
        uid: drvUid,
        email: `${drvUid}@teste.vaicar.app`,
        currentLocation: freshLocation(LOC_2KM_AWAY),
      }));

      const estRes = await request(app)
        .post('/api/v1/rides/estimate')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({ origin: PICKUP_ORIGIN, destination: SHORT_DEST });

      expect(estRes.status).toBe(200);
      const opt = estRes.body.data.availableDrivers.find((d: any) => d.driverId === drvUid);
      // Short trip raw fare = 5.00 + 0.5*1.00 + 3*0.25 = 6.25 -> protected by minimumFare = 12.00
      expect(opt.tripFareAmount).toBe(12.00);
      expect(opt.pickupFee).toBe(4.00);
      expect(opt.fareAmount).toBe(16.00);
      expect(opt.driverTotalEntitlement).toBe(16.00);

      await saveDriverProfile(makeDriver({ uid: drvUid, email: `${drvUid}@teste.vaicar.app`, isOnline: false }));
    });
  });

  describe('8, 9 & 10. Promotional discounts, subsidies, 100% driver entitlement & ZERO platform commission on pickup fee', () => {
    it('applies 5% verified discount and R$ 5 referral subsidy ONLY to tripFare, transfers 100% pickupFee to driver, and charges 0% commission on pickupFee', async () => {
      // Unit verification with weekly_percent_10 plan (10% commission)
      const weeklyDriver = { subscriptionPlan: 'weekly_percent_10' as const };
      const monthlyDriver = { subscriptionPlan: 'monthly_100' as const };

      const pickupCalc = {
        pickupFee: 10.00,
        pickupDistanceKm: 5.0,
        pickupDurationMinutes: 13,
        pickupFeeApplied: true,
        gpsValid: true,
      };

      // Trip fare R$ 30.00, pickup fee R$ 10.00, verified 5% discount (R$ 1.50 on tripFare) + referral discount R$ 5.00
      const breakdownWeekly = composeRidePricingBreakdown({
        tripFareAmount: 30.00,
        pickupCalc,
        hasVerifiedDiscount: true,
        hasReferralDiscount: true,
        driver: weeklyDriver,
      });

      expect(breakdownWeekly.tripFareAmount).toBe(30.00);
      expect(breakdownWeekly.pickupFee).toBe(10.00);
      expect(breakdownWeekly.verifiedDiscountAmount).toBe(1.50); // 5% of 30.00 ONLY (not of 40.00)
      expect(breakdownWeekly.referralDiscountAmount).toBe(5.00);
      expect(breakdownWeekly.discountAmount).toBe(6.50);
      expect(breakdownWeekly.discountedTripFareAmount).toBe(23.50);
      expect(breakdownWeekly.passengerTotal).toBe(33.50); // 23.50 + 10.00
      expect(breakdownWeekly.originalFareAmount).toBe(40.00); // 30.00 + 10.00
      expect(breakdownWeekly.platformSubsidyAmount).toBe(5.00);
      expect(breakdownWeekly.platformSubsidyStatus).toBe('PENDING_SETTLEMENT');

      // Driver receives full trip entitlement (30.00) + 100% of pickupFee (10.00) = 40.00
      expect(breakdownWeekly.driverTotalEntitlement).toBe(40.00);

      // Platform commission (10%) applies STRICTLY to tripFare (30.00), NEVER to pickupFee (10.00)!
      expect(breakdownWeekly.platformCommissionRate).toBe(0.10);
      expect(breakdownWeekly.platformCommissionBaseAmount).toBe(30.00);
      expect(breakdownWeekly.platformCommissionAmount).toBe(3.00); // 10% of 30.00 (NOT 4.00!)
      expect(breakdownWeekly.pickupFeeCommissionAmount).toBe(0);
      expect(breakdownWeekly.driverNetAfterCommission).toBe(37.00); // (30.00 - 3.00) + 10.00

      // Monthly R$ 100 plan has 0% per-ride commission
      const commMonthly = calculatePlatformCommission(monthlyDriver, 30.00);
      expect(commMonthly.platformCommissionRate).toBe(0);
      expect(commMonthly.platformCommissionAmount).toBe(0);
      expect(commMonthly.pickupFeeCommissionAmount).toBe(0);

      // End-to-end API test with referral credit + weekly_percent_10 driver
      await updatePlatformPricing({
        pickupFeeEnabled: true,
        pickupBaseFee: 1.00,
        pickupPerKmRate: 1.50,
        pickupPerMinuteRate: 0.20,
      });

      const passUid = `pf-pass-promo-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({
        uid: passUid,
        email: passEmail,
        hasCriminalRecordCheck: false,
        referralDiscountAvailable: false,
        referralCreditBalance: 10.00,
        totalRides: 2,
      }));

      const drvUid = `pf-drv-weekly10-${Date.now()}`;
      const drvEmail = `${drvUid}@teste.vaicar.app`;
      await saveDriverProfile(makeDriver({
        uid: drvUid,
        email: drvEmail,
        subscriptionPlan: 'weekly_percent_10',
        currentLocation: freshLocation(LOC_2KM_AWAY), // 2 km, 5 min -> pickupFee = 1 + 3 + 1 = 5.00
      }));

      const reqRes = await request(app)
        .post('/api/v1/rides/request')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          paymentMethod: 'PIX',
          applyReferralCredit: true,
          requestedDriverId: drvUid,
        });

      expect(reqRes.status).toBe(201);
      const ride = reqRes.body.data;
      // tripFare = 37.85, pickupFee = 5.00, referralCredit = 5.00
      expect(ride.tripFareAmount).toBe(37.85);
      expect(ride.pickupFee).toBe(5.00);
      expect(ride.originalFareAmount).toBe(42.85);
      expect(ride.fareAmount).toBe(37.85); // (37.85 - 5.00) + 5.00
      expect(ride.passengerFareAmount).toBe(37.85);
      expect(ride.platformSubsidyAmount).toBe(5.00);
      expect(ride.driverTotalEntitlement).toBe(42.85); // 37.85 + 5.00 (full pickup fee!)
      expect(ride.platformCommissionRate).toBe(0.10);
      expect(ride.platformCommissionBaseAmount).toBe(37.85); // excludes pickupFee!
      expect(ride.platformCommissionAmount).toBe(3.79); // round2(37.85 * 0.10) — NOT 4.29!

      // Complete ride and check receipt persists exact breakdown
      await request(app).post(`/api/v1/rides/${ride.id}/accept`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});
      await request(app).post(`/api/v1/rides/${ride.id}/arrived`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});
      await request(app).post(`/api/v1/rides/${ride.id}/start`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});
      const completeRes = await request(app)
        .post(`/api/v1/rides/${ride.id}/complete`)
        .set('Authorization', `Bearer ${drvUid}:${drvEmail}`)
        .send({ paymentApproved: true });

      expect(completeRes.status).toBe(200);
      const receipt = completeRes.body.data.receipt;
      expect(receipt.tripFareAmount).toBe(37.85);
      expect(receipt.pickupFee).toBe(5.00);
      expect(receipt.fareAmount).toBe(37.85);
      expect(receipt.originalFareAmount).toBe(42.85);
      expect(receipt.driverTotalEntitlement).toBe(42.85);
      expect(receipt.platformSubsidyAmount).toBe(5.00);
      expect(receipt.platformCommissionRate).toBe(0.10);
      expect(receipt.platformCommissionBaseAmount).toBe(37.85);
      expect(receipt.platformCommissionAmount).toBe(3.79);

      await saveDriverProfile(makeDriver({ uid: drvUid, email: drvEmail, isOnline: false }));
    });
  });

  describe('11. No double counting across estimate, request, dispatch, decline, cancel-redispatch, approach, and completion', () => {
    it('prevents double counting on dispatched offer accept, GPS updates during approach, decline to farther driver, and driver cancel redispatch', async () => {
      await updatePlatformPricing({
        pickupFeeEnabled: true,
        pickupBaseFee: 1.50,
        pickupPerKmRate: 1.25,
        pickupPerMinuteRate: 0,
      });

      const passUid = `pf-pass-nodouble-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const drv1Uid = `pf-drv-nodouble-1-${Date.now()}`;
      const drv1Email = `${drv1Uid}@teste.vaicar.app`;
      const drv2Uid = `pf-drv-nodouble-2-${Date.now()}`;
      const drv2Email = `${drv2Uid}@teste.vaicar.app`;

      // Driver 1 is 2 km away (pickupFee = 4.00); Driver 2 is 5 km away (pickupFee = 7.75)
      await saveDriverProfile(makeDriver({
        uid: drv1Uid,
        email: drv1Email,
        subscriptionPlan: 'weekly_percent_10',
        currentLocation: freshLocation(LOC_2KM_AWAY),
      }));
      await saveDriverProfile(makeDriver({
        uid: drv2Uid,
        email: drv2Email,
        subscriptionPlan: 'weekly_percent_10',
        currentLocation: freshLocation(LOC_5KM_AWAY),
      }));

      // Create ride WITHOUT pre-selected driver -> base ride starts with tripFare = 37.85, pickupFee = 0
      const rideId = `pf-ride-dispatch-${Date.now()}`;
      const baseRide: Ride = {
        id: rideId,
        serviceType: 'ride',
        passengerId: passUid,
        passengerName: 'Passageiro NoDouble',
        passengerPhone: '+5512998887766',
        origin: PICKUP_ORIGIN,
        destination: MARESIAS_DEST,
        distanceKm: 17.1,
        durationMinutes: 43,
        fareAmount: 37.85,
        tripFareAmount: 37.85,
        pickupFee: 0,
        pickupDistanceKm: 0,
        pickupDurationMinutes: 0,
        pickupFeeApplied: false,
        originalFareAmount: 37.85,
        passengerFareAmount: 37.85,
        driverTotalEntitlement: 37.85,
        platformSubsidyAmount: 0,
        platformSubsidyStatus: 'NONE',
        paymentMethod: 'PIX',
        paymentStatus: 'PENDING',
        status: 'REQUESTED',
        requestedAt: new Date().toISOString(),
        declinedDriverIds: [],
      };
      await saveRide(baseRide);

      // Dispatch to nearest candidate (Driver 1, 2 km away -> pickupFee = 4.00)
      const offer1 = await dispatchNextCandidate(rideId);
      expect(offer1).not.toBeNull();
      expect(offer1!.driverId).toBe(drv1Uid);
      expect(offer1!.tripFareAmount).toBe(37.85);
      expect(offer1!.pickupFee).toBe(4.00);
      expect(offer1!.fareAmount).toBe(41.85);
      expect(offer1!.driverTotalEntitlement).toBe(41.85);
      expect(offer1!.platformCommissionBaseAmount).toBe(37.85);
      expect(offer1!.platformCommissionAmount).toBe(3.79);

      // Driver 1 accepts via acceptOffer -> exact offer snapshot applied ONCE
      const acceptedBy1 = await acceptOffer(offer1!.id, drv1Uid);
      expect(acceptedBy1.tripFareAmount).toBe(37.85);
      expect(acceptedBy1.pickupFee).toBe(4.00);
      expect(acceptedBy1.fareAmount).toBe(41.85);
      expect(acceptedBy1.driverTotalEntitlement).toBe(41.85);

      // Driver 1 updates GPS while approaching -> fare and pickupFee remain locked & immutable!
      await request(app)
        .post('/api/v1/drivers/location')
        .set('Authorization', `Bearer ${drv1Uid}:${drv1Email}`)
        .send({ lat: PICKUP_ORIGIN.lat + 0.005, lng: PICKUP_ORIGIN.lng });
      const duringApproach = await getRide(rideId);
      expect(duringApproach!.fareAmount).toBe(41.85);
      expect(duringApproach!.pickupFee).toBe(4.00);

      // Now Driver 1 cancels BEFORE IN_PROGRESS -> ride must strip Driver 1's pickupFee and redispatch cleanly to Driver 2!
      const cancelRes = await request(app)
        .post(`/api/v1/rides/${rideId}/cancel`)
        .set('Authorization', `Bearer ${drv1Uid}:${drv1Email}`)
        .send({ reason: 'Pneu furado' });
      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.data.redispatched).toBe(true);
      expect(cancelRes.body.data.pickupFee).toBe(0);
      expect(cancelRes.body.data.fareAmount).toBe(37.85);

      // Wait briefly for redispatch to Driver 2 (5 km away -> pickupFee = 7.75)
      await new Promise((r) => setTimeout(r, 150));
      const offer2 = await getActivePendingOfferForDriver(drv2Uid);
      expect(offer2).not.toBeNull();
      expect(offer2!.rideId).toBe(rideId);
      expect(offer2!.tripFareAmount).toBe(37.85);
      expect(offer2!.pickupFee).toBe(7.75);
      // CRITICAL: must be 37.85 + 7.75 = 45.60 (NOT 37.85 + 4.00 + 7.75 = 49.60!)
      expect(offer2!.fareAmount).toBe(45.60);
      expect(offer2!.driverTotalEntitlement).toBe(45.60);

      // Driver 2 accepts and completes -> receipt has exact single pickupFee = 7.75
      const acceptedBy2 = await acceptOffer(offer2!.id, drv2Uid);
      expect(acceptedBy2.pickupFee).toBe(7.75);
      expect(acceptedBy2.fareAmount).toBe(45.60);
      expect(acceptedBy2.driverTotalEntitlement).toBe(45.60);

      await request(app).post(`/api/v1/rides/${rideId}/arrived`).set('Authorization', `Bearer ${drv2Uid}:${drv2Email}`).send({});
      await request(app).post(`/api/v1/rides/${rideId}/start`).set('Authorization', `Bearer ${drv2Uid}:${drv2Email}`).send({});
      const doneRes = await request(app)
        .post(`/api/v1/rides/${rideId}/complete`)
        .set('Authorization', `Bearer ${drv2Uid}:${drv2Email}`)
        .send({ paymentApproved: true });

      expect(doneRes.status).toBe(200);
      expect(doneRes.body.data.ride.pickupFee).toBe(7.75);
      expect(doneRes.body.data.ride.fareAmount).toBe(45.60);
      expect(doneRes.body.data.receipt.tripFareAmount).toBe(37.85);
      expect(doneRes.body.data.receipt.pickupFee).toBe(7.75);
      expect(doneRes.body.data.receipt.fareAmount).toBe(45.60);
      expect(doneRes.body.data.receipt.driverTotalEntitlement).toBe(45.60);
      expect(doneRes.body.data.receipt.platformCommissionAmount).toBe(3.79); // 10% of 37.85 only!

      // Also verify Driver 1 declining an offer never leaks pickupFee to Driver 2
      const rideIdDecline = `pf-ride-decline-${Date.now()}`;
      await saveDriverProfile(makeDriver({ uid: drv1Uid, email: drv1Email, isOnline: true, currentLocation: freshLocation(LOC_2KM_AWAY) }));
      await saveDriverProfile(makeDriver({ uid: drv2Uid, email: drv2Email, isOnline: true, currentLocation: freshLocation(LOC_5KM_AWAY) }));
      await saveRide({ ...baseRide, id: rideIdDecline, declinedDriverIds: [] });

      const dOffer1 = await dispatchNextCandidate(rideIdDecline);
      expect(dOffer1!.driverId).toBe(drv1Uid);
      expect(dOffer1!.pickupFee).toBe(4.00);
      await declineOffer(dOffer1!.id, drv1Uid);
      const dOffer2 = await getActivePendingOfferForDriver(drv2Uid);
      expect(dOffer2).not.toBeNull();
      expect(dOffer2!.rideId).toBe(rideIdDecline);
      expect(dOffer2!.pickupFee).toBe(7.75);
      expect(dOffer2!.fareAmount).toBe(45.60);

      // Cleanup
      await saveRideOffer({ ...dOffer2!, status: 'EXPIRED' });
      await saveRide({ ...(await getRide(rideIdDecline))!, status: 'CANCELLED_BY_SYSTEM' });
      await saveDriverProfile(makeDriver({ uid: drv1Uid, email: drv1Email, isOnline: false }));
      await saveDriverProfile(makeDriver({ uid: drv2Uid, email: drv2Email, isOnline: false }));
    });
  });

  describe('12. Historical rides and receipts without pickupFee remain fully compatible', () => {
    it('reads legacy rides and receipts without pickupFee and preserves historical totals', async () => {
      const passUid = `pf-pass-legacy-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const drvUid = `pf-drv-legacy-${Date.now()}`;
      const drvEmail = `${drvUid}@teste.vaicar.app`;
      await saveDriverProfile(makeDriver({ uid: drvUid, email: drvEmail, isOnline: false }));

      const legacyReceiptId = `rec-legacy-${Date.now()}`;
      const legacyRideId = `ride-legacy-${Date.now()}`;
      const now = new Date().toISOString();

      const legacyRide: Ride = {
        id: legacyRideId,
        serviceType: 'ride',
        passengerId: passUid,
        passengerName: 'Passageiro Histórico',
        passengerPhone: '+5512998887766',
        driverId: drvUid,
        driverName: 'Motorista Histórico',
        origin: PICKUP_ORIGIN,
        destination: MARESIAS_DEST,
        distanceKm: 17.1,
        durationMinutes: 43,
        fareAmount: 37.85,
        originalFareAmount: 37.85,
        passengerFareAmount: 37.85,
        driverTotalEntitlement: 37.85,
        paymentMethod: 'CASH',
        paymentStatus: 'PAID',
        paymentApprovedByDriver: true,
        status: 'COMPLETED',
        requestedAt: now,
        completedAt: now,
        receiptId: legacyReceiptId,
      };
      await saveRide(legacyRide);

      const legacyReceipt: Receipt = {
        id: legacyReceiptId,
        rideId: legacyRideId,
        receiptNumber: 'VCR-2025-00001',
        passengerName: 'Passageiro Histórico',
        passengerEmail: passEmail,
        passengerPhone: '+5512998887766',
        driverName: 'Motorista Histórico',
        vehicleDescription: 'Chevrolet Onix',
        vehiclePlate: 'OLD1A23',
        dateTime: now,
        originAddress: PICKUP_ORIGIN.address,
        destinationAddress: MARESIAS_DEST.address,
        distanceKm: 17.1,
        durationMinutes: 43,
        fareAmount: 37.85,
        originalFareAmount: 37.85,
        passengerFareAmount: 37.85,
        driverTotalEntitlement: 37.85,
        paymentMethod: 'CASH',
        paymentStatus: 'PAID',
        generatedAt: now,
      };
      await saveReceipt(legacyReceipt);

      const rideRes = await request(app)
        .get(`/api/v1/rides/${legacyRideId}`)
        .set('Authorization', `Bearer ${passUid}:${passEmail}`);
      expect(rideRes.status).toBe(200);
      expect(rideRes.body.data.fareAmount).toBe(37.85);
      expect(rideRes.body.data.tripFareAmount).toBe(37.85);
      expect(rideRes.body.data.pickupFee).toBe(0);
      expect(rideRes.body.data.pickupFeeApplied).toBe(false);
      expect(rideRes.body.data.driverTotalEntitlement).toBe(37.85);

      const recRes = await request(app).get(`/api/v1/receipts/${legacyReceiptId}`);
      expect(recRes.status).toBe(200);
      expect(recRes.body.data.fareAmount).toBe(37.85);
      expect(recRes.body.data.driverTotalEntitlement).toBe(37.85);
    });
  });

  describe('13. CASH, PIX and CARD_MACHINE flows and manual driver confirmation remain unchanged', () => {
    it.each(['CASH', 'PIX', 'CARD_MACHINE'] as const)(
      'completes full %s payment flow including manual driver payment approval with pickupFee persisted',
      async (method) => {
        await updatePlatformPricing({
          pickupFeeEnabled: true,
          pickupBaseFee: 1.50,
          pickupPerKmRate: 1.25,
          pickupPerMinuteRate: 0,
        });

        const passUid = `pf-pass-pay-${method}-${Date.now()}`;
        const passEmail = `${passUid}@teste.vaicar.app`;
        await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

        const drvUid = `pf-drv-pay-${method}-${Date.now()}`;
        const drvEmail = `${drvUid}@teste.vaicar.app`;
        await saveDriverProfile(makeDriver({
          uid: drvUid,
          email: drvEmail,
          currentLocation: freshLocation(LOC_2KM_AWAY),
        }));

        const reqRes = await request(app)
          .post('/api/v1/rides/request')
          .set('Authorization', `Bearer ${passUid}:${passEmail}`)
          .send({
            origin: PICKUP_ORIGIN,
            destination: MARESIAS_DEST,
            paymentMethod: method,
            requestedDriverId: drvUid,
          });
        expect(reqRes.status).toBe(201);
        const rideId = reqRes.body.data.id;
        expect(reqRes.body.data.paymentMethod).toBe(method);
        expect(reqRes.body.data.pickupFee).toBe(4.00);
        expect(reqRes.body.data.fareAmount).toBe(41.85);

        await request(app).post(`/api/v1/rides/${rideId}/accept`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});
        await request(app).post(`/api/v1/rides/${rideId}/arrived`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});
        await request(app).post(`/api/v1/rides/${rideId}/start`).set('Authorization', `Bearer ${drvUid}:${drvEmail}`).send({});

        // For PIX, verify /pix returns total fare including pickup fee & declare-payment does NOT auto-approve
        if (method === 'PIX') {
          const pixRes = await request(app)
            .get(`/api/v1/rides/${rideId}/pix`)
            .set('Authorization', `Bearer ${passUid}:${passEmail}`);
          expect(pixRes.status).toBe(200);
          expect(pixRes.body.fareAmount).toBe(41.85);
          expect(pixRes.body.driverPixKey).toBe('12991112233');

          const declRes = await request(app)
            .post(`/api/v1/rides/${rideId}/declare-payment`)
            .set('Authorization', `Bearer ${passUid}:${passEmail}`)
            .send({});
          expect(declRes.status).toBe(200);
          expect(declRes.body.data.paymentStatus).toBe('PAYMENT_PENDING_DRIVER_CONFIRMATION');
          expect(declRes.body.data.paymentApprovedByDriver).not.toBe(true);
        }

        // Complete with paymentApproved: false -> waits for manual driver confirmation
        const compRes = await request(app)
          .post(`/api/v1/rides/${rideId}/complete`)
          .set('Authorization', `Bearer ${drvUid}:${drvEmail}`)
          .send({ paymentApproved: false });
        expect(compRes.status).toBe(200);
        expect(compRes.body.data.ride.paymentApprovedByDriver).toBe(false);

        // Driver manually confirms payment via existing endpoint
        const approveRes = await request(app)
          .post(`/api/v1/drivers/rides/${rideId}/approve-payment`)
          .set('Authorization', `Bearer ${drvUid}:${drvEmail}`)
          .send({});
        expect(approveRes.status).toBe(200);
        expect(approveRes.body.data.ride.paymentStatus).toBe('PAID');
        expect(approveRes.body.data.ride.paymentApprovedByDriver).toBe(true);
        expect(approveRes.body.data.receipt.paymentMethod).toBe(method);
        expect(approveRes.body.data.receipt.tripFareAmount).toBe(37.85);
        expect(approveRes.body.data.receipt.pickupFee).toBe(4.00);
        expect(approveRes.body.data.receipt.fareAmount).toBe(41.85);
        expect(approveRes.body.data.receipt.driverTotalEntitlement).toBe(41.85);

        const persistedReceipt = await getReceipt(approveRes.body.data.receipt.id);
        expect(persistedReceipt).not.toBeNull();
        expect(persistedReceipt!.pickupFee).toBe(4.00);
        expect(persistedReceipt!.tripFareAmount).toBe(37.85);

        await saveDriverProfile(makeDriver({ uid: drvUid, email: drvEmail, isOnline: false }));
      }
    );
  });

  describe('14. Delivery pricing and delivery workflows remain completely unchanged', () => {
    it('never applies pickup fee to deliveries even when pickup fee rates are configured', async () => {
      await updatePlatformPricing({
        deliveryMinimumFee: 10.00,
        deliveryPerKmRate: 2.00,
        deliveryWaitingPerMinuteRate: 0.50,
        pickupFeeEnabled: true,
        pickupBaseFee: 3.00,
        pickupPerKmRate: 2.00,
        pickupPerMinuteRate: 0.50,
      });

      // Pure unit check
      const unitDeliv = calculatePickupFeeForDriver(
        { currentLocation: freshLocation(LOC_5KM_AWAY) },
        PICKUP_ORIGIN,
        { pickupFeeEnabled: true, pickupBaseFee: 3.00, pickupPerKmRate: 2.00, pickupPerMinuteRate: 0.50 },
        { serviceType: 'delivery' }
      );
      expect(unitDeliv.pickupFee).toBe(0);
      expect(unitDeliv.pickupFeeApplied).toBe(false);

      const passUid = `pf-pass-deliv-${Date.now()}`;
      const passEmail = `${passUid}@teste.vaicar.app`;
      await savePassengerProfile(makePassenger({ uid: passUid, email: passEmail }));

      const courierUid = `pf-courier-5km-${Date.now()}`;
      const courierEmail = `${courierUid}@teste.vaicar.app`;
      await saveDriverProfile(makeDriver({
        uid: courierUid,
        email: courierEmail,
        name: 'Entregador 5 km',
        isCourier: true,
        servicesOffered: ['delivery'],
        vehicle: { type: 'motorcycle', brand: 'Honda', model: 'CG 160', year: 2023, color: 'Preta', plate: 'DLV5A55' },
        currentLocation: freshLocation(LOC_5KM_AWAY),
      }));

      // Estimate delivery: 17.1 km -> deliveryMinimumFee (10) + 17.1 * 2.00 = 44.20 (NO pickup fee!)
      const estRes = await request(app)
        .post('/api/v1/rides/estimate')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          serviceType: 'delivery',
        });

      expect(estRes.status).toBe(200);
      expect(estRes.body.data.serviceType).toBe('delivery');
      expect(estRes.body.data.pickupFee).toBe(0);
      expect(estRes.body.data.pickupFeeApplied).toBe(false);
      const courierOpt = estRes.body.data.availableDrivers.find((d: any) => d.driverId === courierUid);
      expect(courierOpt).toBeDefined();
      expect(courierOpt.fareAmount).toBe(round2(10.00 + 17.1 * 2.00));
      expect(courierOpt.pickupFee).toBeUndefined();

      // Request, accept, complete delivery
      const reqRes = await request(app)
        .post('/api/v1/rides/request')
        .set('Authorization', `Bearer ${passUid}:${passEmail}`)
        .send({
          origin: PICKUP_ORIGIN,
          destination: MARESIAS_DEST,
          serviceType: 'delivery',
          paymentMethod: 'PIX',
          requestedDriverId: courierUid,
          deliveryDetails: {
            recipientName: 'João Destinatário',
            recipientPhone: '+5512991110000',
            packageNotes: 'Envelope urgente',
          },
        });
      expect(reqRes.status).toBe(201);
      expect(reqRes.body.data.fareAmount).toBe(44.20);
      expect(reqRes.body.data.pickupFee).toBe(0);
      expect(reqRes.body.data.pickupFeeApplied).toBe(false);

      const delivId = reqRes.body.data.id;
      await request(app).post(`/api/v1/rides/${delivId}/accept`).set('Authorization', `Bearer ${courierUid}:${courierEmail}`).send({});
      await request(app).post(`/api/v1/rides/${delivId}/arrived`).set('Authorization', `Bearer ${courierUid}:${courierEmail}`).send({});
      await request(app).post(`/api/v1/rides/${delivId}/start`).set('Authorization', `Bearer ${courierUid}:${courierEmail}`).send({});
      const completeRes = await request(app)
        .post(`/api/v1/rides/${delivId}/complete`)
        .set('Authorization', `Bearer ${courierUid}:${courierEmail}`)
        .send({ paymentApproved: true });
      expect(completeRes.status).toBe(200);
      expect(completeRes.body.data.ride.fareAmount).toBe(44.20);
      expect(completeRes.body.data.ride.pickupFee).toBe(0);
      expect(completeRes.body.data.receipt.fareAmount).toBe(44.20);
      expect(completeRes.body.data.receipt.pickupFee).toBeUndefined();

      await saveDriverProfile(makeDriver({ uid: courierUid, email: courierEmail, isOnline: false }));
    });
  });
});
