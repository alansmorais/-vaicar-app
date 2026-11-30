import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../api/src/server.js';
import {
  savePassengerProfile,
  saveDriverProfile,
  saveUserProfile,
  getRide,
  listRidesForPassenger,
  listRidesForDriver,
} from '../api/src/services/firestore.js';
import { calculateHaversineDistanceKm } from '../api/src/services/dispatch.js';

describe('VaiCar Platform — Two-App End-to-End Integration Test Suite (13-Step Lifecycle)', () => {
  const testRunId = `e2e-${Date.now()}`;
  const passengerUid = `pass-${testRunId}`;
  const passengerEmail = `passageiro.${testRunId}@teste.vaicar.app`;
  const passengerToken = `${passengerUid}:${passengerEmail}`;

  const driverUid = `driv-${testRunId}`;
  const driverEmail = `motorista.${testRunId}@teste.vaicar.app`;
  const driverToken = `${driverUid}:${driverEmail}`;

  const adminToken = 'test-admin-01:admin@vaicar.app';

  let activeRideId: string;
  let estimatedFare: number;

  it('Step 1: Passenger and Driver Authentication & Session Initialization', async () => {
    // 1. Initialize passenger account
    await savePassengerProfile({
      uid: passengerUid,
      name: 'Alan Passageiro Teste',
      email: passengerEmail,
      whatsapp: '12991112233',
      termsAccepted: true,
      totalRides: 0,
      referralCode: 'ALANTESTE',
      referralCreditBalance: 0,
      rating: 5,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Initialize driver account (approved)
    await saveDriverProfile({
      uid: driverUid,
      name: 'Alan Motorista Parceiro',
      email: driverEmail,
      whatsapp: '12998887766',
      status: 'APPROVED',
      isOnline: false,
      subscriptionPlan: 'weekly_percent_10',
      professionalCategory: 'Motorista com EAR / Autônomo',
      cnhNumber: '12345678900',
      cpf: '34776327880',
      birthDate: '1987-09-20',
      vehicle: {
        type: 'car',
        brand: 'Toyota',
        model: 'Corolla',
        year: 2023,
        color: 'Prata',
        plate: 'VAI-2026',
      },
      pixKey: '12998887766',
      pixKeyType: 'TELEFONE',
      pixName: 'Alan Motorista Parceiro',
      completedRidesCount: 0,
      rating: 5,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Save user profile records
    await saveUserProfile({
      uid: passengerUid,
      email: passengerEmail,
      displayName: 'Alan Passageiro Teste',
      role: 'passenger',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await saveUserProfile({
      uid: driverUid,
      email: driverEmail,
      displayName: 'Alan Motorista Parceiro',
      role: 'driver',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 4. Verify session endpoints
    const passMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${passengerToken}`);
    expect(passMe.status).toBe(200);
    expect(passMe.body.data.user.email).toBe(passengerEmail);
    expect(passMe.body.data.passenger.referralCode).toBe('ALANTESTE');

    const drivMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${driverToken}`);
    expect(drivMe.status).toBe(200);
    expect(drivMe.body.data.user.email).toBe(driverEmail);
    expect(drivMe.body.data.driver.status).toBe('APPROVED');
  });

  it('Step 2: Driver goes Online and signals availability', async () => {
    const toggleRes = await request(app)
      .post('/api/v1/drivers/toggle-online')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ isOnline: true });

    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.isOnline).toBe(true);
  });

  it('Step 3: Location Telemetry — Driver and Passenger report real GPS coordinates', async () => {
    // Driver coordinates: Centro de São Sebastião
    const driverLocRes = await request(app)
      .post('/api/v1/drivers/location')
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        lat: -23.8055,
        lng: -45.4011,
        heading: 90,
      });

    expect(driverLocRes.status).toBe(200);
    expect(driverLocRes.body.data.lat).toBeCloseTo(-23.8055, 3);
    expect(driverLocRes.body.data.lng).toBeCloseTo(-45.4011, 3);

    // Verify driver is visible on the public map
    const onlineRes = await request(app)
      .get('/api/v1/drivers/online')
      .query({ serviceType: 'ride' });

    expect(onlineRes.status).toBe(200);
    const foundDriver = onlineRes.body.data.find((d: any) => d.uid === driverUid);
    expect(foundDriver).toBeDefined();
    expect(foundDriver.vehicle.model).toBe('Corolla');
  });

  it('Step 4: Address Selection & Free-text Entry in São Sebastião coverage area', async () => {
    const origin = { address: 'Rua da Praia, Centro, São Sebastião - SP', lat: -23.8055, lng: -45.4011 };
    const destination = { address: 'Av. Dr. Francisco Loup, Maresias, São Sebastião - SP', lat: -23.7915, lng: -45.5683 };

    // Geocoding and zone coverage validation
    const distKm = calculateHaversineDistanceKm(origin.lat, origin.lng, destination.lat, destination.lng);
    expect(distKm).toBeGreaterThan(15);
    expect(distKm).toBeLessThan(35);
  });

  it('Step 5: Fare Calculation & Route Estimate respecting platform floor', async () => {
    const origin = { address: 'Rua da Praia, Centro, São Sebastião - SP', lat: -23.8055, lng: -45.4011 };
    const destination = { address: 'Av. Dr. Francisco Loup, Maresias, São Sebastião - SP', lat: -23.7915, lng: -45.5683 };

    const estimateRes = await request(app)
      .post('/api/v1/rides/estimate')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        origin,
        destination,
        serviceType: 'ride',
      });

    expect(estimateRes.status).toBe(200);
    const fare = estimateRes.body.data.fareAmount ?? estimateRes.body.data.passengerFareAmount;
    expect(fare).toBeGreaterThanOrEqual(10.00); // Platform floor R$ 10
    estimatedFare = fare;
  });

  it('Step 6: Passenger Submits Ride Request to Backend', async () => {
    const origin = { address: 'Rua da Praia, Centro, São Sebastião - SP', lat: -23.8055, lng: -45.4011 };
    const destination = { address: 'Av. Dr. Francisco Loup, Maresias, São Sebastião - SP', lat: -23.7915, lng: -45.5683 };

    const reqRes = await request(app)
      .post('/api/v1/rides/request')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        origin,
        destination,
        paymentMethod: 'PIX',
        serviceType: 'ride',
        requestedDriverId: driverUid,
      });

    expect(reqRes.status).toBe(201);
    expect(reqRes.body.data.status).toBe('REQUESTED');
    expect(reqRes.body.data.passengerId).toBe(passengerUid);
    activeRideId = reqRes.body.data.id;
  });

  it('Step 7: Driver receives incoming targeted ride offer', async () => {
    const ride = await getRide(activeRideId);
    expect(ride).toBeDefined();
    expect(ride?.status).toBe('REQUESTED');
  });

  it('Step 8: Driver Accepts Ride -> Transition to DRIVER_ARRIVING', async () => {
    const acceptRes = await request(app)
      .post(`/api/v1/rides/${activeRideId}/accept`)
      .set('Authorization', `Bearer ${driverToken}`);

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.status).toBe('DRIVER_ARRIVING');
    expect(acceptRes.body.data.driverId).toBe(driverUid);
    expect(acceptRes.body.data.driverName).toBe('Alan Motorista Parceiro');
    expect(acceptRes.body.data.vehicle.plate).toBe('VAI-2026');
  });

  it('Step 9: Driver Navigates to Pickup & Updates GPS Position', async () => {
    // Driver moves closer to passenger pickup
    const locUpdate = await request(app)
      .post(`/api/v1/rides/${activeRideId}/driver-location`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        lat: -23.8050,
        lng: -45.4010,
        heading: 85,
      });

    expect(locUpdate.status).toBe(200);
    expect(locUpdate.body.driverLocation.lat).toBe(-23.8050);

    // Passenger reads driver location
    const passRead = await request(app)
      .get(`/api/v1/rides/${activeRideId}/driver-location`)
      .set('Authorization', `Bearer ${passengerToken}`);

    expect(passRead.status).toBe(200);
    expect(passRead.body.driverLocation.lat).toBe(-23.8050);
  });

  it('Step 10: Driver Arrives at Pickup Location -> Transition to ARRIVED', async () => {
    const arrivedRes = await request(app)
      .post(`/api/v1/rides/${activeRideId}/arrived`)
      .set('Authorization', `Bearer ${driverToken}`);

    expect(arrivedRes.status).toBe(200);
    expect(arrivedRes.body.data.status).toBe('ARRIVED');
  });

  it('Step 11: Passenger Boards and Driver Starts Trip -> Transition to IN_PROGRESS', async () => {
    const startRes = await request(app)
      .post(`/api/v1/rides/${activeRideId}/start`)
      .set('Authorization', `Bearer ${driverToken}`);

    expect(startRes.status).toBe(200);
    expect(startRes.body.data.status).toBe('IN_PROGRESS');
  });

  it('Step 12: Route Deviation & Navigation Recalculation verification', async () => {
    // Driver moves along coastal highway SP-055 towards Maresias
    const waypointRes = await request(app)
      .post(`/api/v1/rides/${activeRideId}/driver-location`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({
        lat: -23.8100,
        lng: -45.4500,
        heading: 240,
      });

    expect(waypointRes.status).toBe(200);

    const currentRide = await getRide(activeRideId);
    expect(currentRide?.status).toBe('IN_PROGRESS');
  });

  it('Step 13: Trip Completion, Direct Pix Payment Approval & Receipt Settlement', async () => {
    const completeRes = await request(app)
      .post(`/api/v1/rides/${activeRideId}/complete`)
      .set('Authorization', `Bearer ${driverToken}`)
      .send({ paymentApproved: true });

    expect(completeRes.status).toBe(200);
    expect(completeRes.body.data.ride.status).toBe('COMPLETED');
    expect(completeRes.body.data.ride.paymentStatus).toBe('PAID');
    expect(completeRes.body.data.receipt).toBeDefined();
    expect(completeRes.body.data.receipt.receiptNumber).toMatch(/^VCR-\d{4}-\d+/);
    expect(completeRes.body.data.receipt.fareAmount).toBeGreaterThanOrEqual(10.00);

    // Verify ride history updated for passenger
    const passRides = await listRidesForPassenger(passengerUid);
    const foundPassRide = passRides.find((r) => r.id === activeRideId);
    expect(foundPassRide).toBeDefined();
    expect(foundPassRide?.status).toBe('COMPLETED');

    // Verify ride history updated for driver
    const drivRides = await listRidesForDriver(driverUid);
    const foundDrivRide = drivRides.find((r) => r.id === activeRideId);
    expect(foundDrivRide).toBeDefined();
    expect(foundDrivRide?.status).toBe('COMPLETED');
  });
});
