import {
  DriverProfile,
  PlatformPricingSettings,
  Ride,
  RideOffer,
  ServiceType,
} from '../../../shared/src/types.js';
import { config } from '../config/index.js';
import { isDriverGpsFresh } from './firestore.js';

export const WEEKLY_COMMISSION_RATE = 0.10;
export const PICKUP_AT_ORIGIN_THRESHOLD_KM = 0.05; // < 50 meters is treated as already at pickup
export const PICKUP_MINUTES_PER_KM = 2.5; // Matches existing VaiCar urban speed (~24 km/h)

export interface PickupPricingParameters {
  pickupFeeEnabled: boolean;
  pickupBaseFee: number;
  pickupPerKmRate: number;
  pickupPerMinuteRate: number;
  pickupFreeDistanceKm: number;
  pickupMinFee: number;
  pickupMaxFee?: number | null;
}

export interface PickupFeeCalculationResult {
  pickupFee: number;
  pickupDistanceKm: number;
  pickupDurationMinutes: number;
  pickupFeeApplied: boolean;
  gpsValid: boolean;
}

export interface PlatformCommissionBreakdown {
  platformCommissionRate: number;
  platformCommissionBaseAmount: number;
  platformCommissionAmount: number;
  pickupFeeCommissionAmount: 0;
}

export interface RidePricingBreakdown {
  tripFareAmount: number;
  discountedTripFareAmount: number;
  pickupFee: number;
  pickupDistanceKm: number;
  pickupDurationMinutes: number;
  pickupFeeApplied: boolean;
  originalFareAmount: number;
  discountAmount: number;
  discountApplied: boolean;
  verifiedDiscountAmount: number;
  referralDiscountAmount: number;
  referralCreditAmount: number;
  passengerTotal: number;
  driverTotalEntitlement: number;
  platformSubsidyAmount: number;
  platformSubsidyStatus: 'NONE' | 'PENDING_SETTLEMENT';
  platformCommissionRate: number;
  platformCommissionBaseAmount: number;
  platformCommissionAmount: number;
  pickupFeeCommissionAmount: 0;
  driverNetAfterCommission: number;
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function sanitizeNonNegative(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value;
}

export function isValidCoordinatePair(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

export function calculateRawHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Resolves effective pickup fee configuration from PlatformPricingSettings,
 * falling back to safe backend configuration defaults (zero commercial rates unless configured).
 */
export function resolvePickupPricingParameters(
  platformPricing?: Partial<PlatformPricingSettings> | null
): PickupPricingParameters {
  const rawMax = platformPricing?.pickupMaxFee !== undefined
    ? platformPricing.pickupMaxFee
    : config.pickupFee.maxFee;

  const pickupMaxFee =
    rawMax === null || rawMax === undefined
      ? null
      : typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax >= 0
        ? rawMax
        : null;

  return {
    pickupFeeEnabled: platformPricing?.pickupFeeEnabled ?? config.pickupFee.enabled,
    pickupBaseFee: sanitizeNonNegative(platformPricing?.pickupBaseFee, config.pickupFee.baseFee),
    pickupPerKmRate: sanitizeNonNegative(platformPricing?.pickupPerKmRate, config.pickupFee.perKmRate),
    pickupPerMinuteRate: sanitizeNonNegative(platformPricing?.pickupPerMinuteRate, config.pickupFee.perMinuteRate),
    pickupFreeDistanceKm: sanitizeNonNegative(platformPricing?.pickupFreeDistanceKm, config.pickupFee.freeDistanceKm),
    pickupMinFee: sanitizeNonNegative(platformPricing?.pickupMinFee, config.pickupFee.minFee),
    pickupMaxFee,
  };
}

/**
 * Calculates the separate driver pickup / displacement fee from driver GPS to passenger pickup.
 *
 * Conceptual formula (for billable displacement > 0):
 *   pickupFee = pickupBaseFee + (billableDistanceKm * pickupPerKmRate) + (billableDurationMinutes * pickupPerMinuteRate)
 * bounded by optional pickupMinFee and pickupMaxFee.
 *
 * Safety guarantees:
 * - Never applies to deliveries (always returns 0).
 * - Never invents a distance or fee when driver GPS is missing, invalid, or stale.
 * - Never charges distance/duration when the driver is already at pickup (< 50 m / within free radius).
 */
export function calculatePickupFeeForDriver(
  driver: Pick<DriverProfile, 'currentLocation'> | null | undefined,
  pickupOrigin: { lat: number; lng: number } | null | undefined,
  platformPricing?: Partial<PlatformPricingSettings> | null,
  options?: {
    serviceType?: ServiceType;
    pickupDurationMinutesOverride?: number;
  }
): PickupFeeCalculationResult {
  const zeroResult = (gpsValid: boolean, pickupDistanceKm = 0, pickupDurationMinutes = 0): PickupFeeCalculationResult => ({
    pickupFee: 0,
    pickupDistanceKm,
    pickupDurationMinutes,
    pickupFeeApplied: false,
    gpsValid,
  });

  // Delivery pricing & workflows must remain completely unchanged.
  if (options?.serviceType === 'delivery') {
    return zeroResult(false, 0, 0);
  }

  if (!pickupOrigin || !isValidCoordinatePair(pickupOrigin.lat, pickupOrigin.lng)) {
    return zeroResult(false, 0, 0);
  }

  const loc = driver?.currentLocation;
  if (!loc || !isValidCoordinatePair(loc.lat, loc.lng)) {
    return zeroResult(false, 0, 0);
  }

  // Enforce existing GPS freshness validation so stale coordinates never generate a pickup charge.
  if (!isDriverGpsFresh(loc)) {
    return zeroResult(false, 0, 0);
  }

  const rawDistanceKm = calculateRawHaversineKm(loc.lat, loc.lng, pickupOrigin.lat, pickupOrigin.lng);
  if (!Number.isFinite(rawDistanceKm) || rawDistanceKm < PICKUP_AT_ORIGIN_THRESHOLD_KM) {
    // Driver is already at the passenger pickup point: zero displacement, zero fee.
    return zeroResult(true, 0, 0);
  }

  const pickupDistanceKm = round1(rawDistanceKm);
  const pickupDurationMinutes =
    typeof options?.pickupDurationMinutesOverride === 'number' &&
    Number.isFinite(options.pickupDurationMinutesOverride) &&
    options.pickupDurationMinutesOverride >= 0
      ? Math.round(options.pickupDurationMinutesOverride)
      : Math.max(1, Math.round(pickupDistanceKm * PICKUP_MINUTES_PER_KM));

  const params = resolvePickupPricingParameters(platformPricing);
  if (!params.pickupFeeEnabled) {
    return zeroResult(true, pickupDistanceKm, pickupDurationMinutes);
  }

  const billableDistanceKm = round1(Math.max(0, pickupDistanceKm - params.pickupFreeDistanceKm));
  if (billableDistanceKm <= 0) {
    return zeroResult(true, pickupDistanceKm, pickupDurationMinutes);
  }

  const billableDurationMinutes =
    params.pickupFreeDistanceKm > 0 && pickupDistanceKm > 0
      ? Math.round(pickupDurationMinutes * (billableDistanceKm / pickupDistanceKm))
      : pickupDurationMinutes;

  const rawPickupFee =
    params.pickupBaseFee +
    billableDistanceKm * params.pickupPerKmRate +
    billableDurationMinutes * params.pickupPerMinuteRate;

  if (!Number.isFinite(rawPickupFee) || rawPickupFee <= 0) {
    return zeroResult(true, pickupDistanceKm, pickupDurationMinutes);
  }

  let boundedFee = rawPickupFee;
  if (params.pickupMinFee > 0 && boundedFee < params.pickupMinFee) {
    boundedFee = params.pickupMinFee;
  }
  if (params.pickupMaxFee !== null && params.pickupMaxFee !== undefined && boundedFee > params.pickupMaxFee) {
    boundedFee = params.pickupMaxFee;
  }

  const pickupFee = round2(Math.max(0, boundedFee));
  return {
    pickupFee,
    pickupDistanceKm,
    pickupDurationMinutes,
    pickupFeeApplied: pickupFee > 0,
    gpsValid: true,
  };
}

/**
 * Returns the driver's per-ride platform commission rate based on their partnership plan:
 * - weekly_percent_10: 10% (0.10) applied strictly to the passenger-to-destination trip fare
 * - monthly_100 (or default): 0% per-ride commission
 */
export function getPlatformCommissionRate(
  driver?: Pick<DriverProfile, 'subscriptionPlan'> | null
): number {
  return driver?.subscriptionPlan === 'weekly_percent_10' ? WEEKLY_COMMISSION_RATE : 0;
}

/**
 * Calculates platform commission STRICTLY on the ride trip fare (excluding pickupFee).
 * Platform commission on pickupFee is unconditionally 0.
 */
export function calculatePlatformCommission(
  driver: Pick<DriverProfile, 'subscriptionPlan'> | null | undefined,
  tripFareAmount: number
): PlatformCommissionBreakdown {
  const rate = getPlatformCommissionRate(driver);
  const safeBase = round2(Math.max(0, Number.isFinite(tripFareAmount) ? tripFareAmount : 0));
  const commissionAmount = round2(safeBase * rate);
  return {
    platformCommissionRate: rate,
    platformCommissionBaseAmount: safeBase,
    platformCommissionAmount: commissionAmount,
    pickupFeeCommissionAmount: 0,
  };
}

/**
 * Composes the complete passenger fare, driver entitlement, subsidy, and platform commission breakdown.
 *
 * Rules guaranteed:
 * - Promotional discounts (5% verified, R$ 5 referral discount, R$ 5 referral credit) apply to tripFare only.
 * - passengerTotal = discountedTripFare + pickupFee
 * - driverTotalEntitlement = tripFare + pickupFee (100% of pickupFee goes to driver)
 * - platformCommission applies ONLY to tripFare (0% on pickupFee)
 * - pickupFee is added exactly once (no double counting)
 */
export function composeRidePricingBreakdown(params: {
  tripFareAmount: number;
  pickupCalc?: PickupFeeCalculationResult | null;
  hasVerifiedDiscount?: boolean;
  hasReferralDiscount?: boolean;
  referralCreditToApply?: number;
  driver?: Pick<DriverProfile, 'subscriptionPlan'> | null;
}): RidePricingBreakdown {
  const tripFareAmount = round2(Math.max(0, params.tripFareAmount));
  const pickupFee = round2(Math.max(0, params.pickupCalc?.pickupFee ?? 0));
  const pickupDistanceKm = params.pickupCalc?.pickupDistanceKm ?? 0;
  const pickupDurationMinutes = params.pickupCalc?.pickupDurationMinutes ?? 0;
  const pickupFeeApplied = Boolean(params.pickupCalc?.pickupFeeApplied && pickupFee > 0);

  let verifiedDiscountAmount = 0;
  if (params.hasVerifiedDiscount) {
    verifiedDiscountAmount = round2(tripFareAmount * 0.05);
  }

  let runningDiscount = verifiedDiscountAmount;
  let referralDiscountAmount = 0;
  if (params.hasReferralDiscount) {
    referralDiscountAmount = round2(Math.min(5.00, Math.max(0, tripFareAmount - runningDiscount - 5.00)));
    runningDiscount = round2(runningDiscount + referralDiscountAmount);
  }

  let referralCreditAmount = 0;
  const requestedCredit = sanitizeNonNegative(params.referralCreditToApply, 0);
  if (requestedCredit > 0 && !params.hasReferralDiscount) {
    referralCreditAmount = round2(Math.min(requestedCredit, Math.max(0, tripFareAmount - runningDiscount - 5.00)));
    runningDiscount = round2(runningDiscount + referralCreditAmount);
  }

  const discountAmount = round2(runningDiscount);
  const discountedTripFareAmount = Math.max(5.00, round2(tripFareAmount - discountAmount));
  const platformSubsidyAmount = round2(referralDiscountAmount + referralCreditAmount);
  const platformSubsidyStatus: 'NONE' | 'PENDING_SETTLEMENT' =
    platformSubsidyAmount > 0 ? 'PENDING_SETTLEMENT' : 'NONE';

  const originalFareAmount = round2(tripFareAmount + pickupFee);
  const passengerTotal = round2(discountedTripFareAmount + pickupFee);
  const driverTotalEntitlement = round2(tripFareAmount + pickupFee);

  const commission = calculatePlatformCommission(params.driver, tripFareAmount);
  const driverNetAfterCommission = round2(driverTotalEntitlement - commission.platformCommissionAmount);

  return {
    tripFareAmount,
    discountedTripFareAmount,
    pickupFee,
    pickupDistanceKm,
    pickupDurationMinutes,
    pickupFeeApplied,
    originalFareAmount,
    discountAmount,
    discountApplied: discountAmount > 0,
    verifiedDiscountAmount,
    referralDiscountAmount,
    referralCreditAmount,
    passengerTotal,
    driverTotalEntitlement,
    platformSubsidyAmount,
    platformSubsidyStatus,
    platformCommissionRate: commission.platformCommissionRate,
    platformCommissionBaseAmount: commission.platformCommissionBaseAmount,
    platformCommissionAmount: commission.platformCommissionAmount,
    pickupFeeCommissionAmount: 0,
    driverNetAfterCommission,
  };
}

/**
 * Safely extracts the base trip fare (without pickup fee) from a Ride record,
 * maintaining full backward compatibility with historical rides that do not store tripFareAmount/pickupFee.
 */
export function extractBaseTripFareFromRide(ride: Pick<Ride, 'fareAmount' | 'originalFareAmount' | 'tripFareAmount' | 'pickupFee'>): number {
  if (typeof ride.tripFareAmount === 'number' && Number.isFinite(ride.tripFareAmount) && ride.tripFareAmount >= 0) {
    return round2(ride.tripFareAmount);
  }
  const existingPickup = sanitizeNonNegative(ride.pickupFee, 0);
  const baseSource = ride.originalFareAmount ?? ride.fareAmount ?? 0;
  return round2(Math.max(0, baseSource - existingPickup));
}

/**
 * Safely extracts the passenger's discounted trip fare (without pickup fee) from a Ride record.
 */
export function extractDiscountedTripFareFromRide(ride: Pick<Ride, 'fareAmount' | 'passengerFareAmount' | 'pickupFee'>): number {
  const existingPickup = sanitizeNonNegative(ride.pickupFee, 0);
  const passengerSource = ride.passengerFareAmount ?? ride.fareAmount ?? 0;
  return round2(Math.max(0, passengerSource - existingPickup));
}

/**
 * Builds the offer-scoped pricing snapshot for a candidate driver during dispatch.
 * Never mutates the base ride before acceptance and never double-counts any existing pickup fee.
 */
export function buildOfferPricingSnapshot(
  ride: Ride,
  driver: DriverProfile,
  platformPricing?: Partial<PlatformPricingSettings> | null
): Pick<
  RideOffer,
  | 'fareAmount'
  | 'originalFareAmount'
  | 'tripFareAmount'
  | 'pickupFee'
  | 'pickupDistanceKm'
  | 'pickupDurationMinutes'
  | 'pickupFeeApplied'
  | 'driverTotalEntitlement'
  | 'platformSubsidyAmount'
  | 'platformCommissionRate'
  | 'platformCommissionBaseAmount'
  | 'platformCommissionAmount'
> {
  if (ride.serviceType === 'delivery') {
    return {
      fareAmount: ride.fareAmount,
      originalFareAmount: ride.originalFareAmount,
      driverTotalEntitlement: ride.driverTotalEntitlement || ride.originalFareAmount || ride.fareAmount,
      platformSubsidyAmount: ride.platformSubsidyAmount || 0,
    };
  }

  const baseTripFare = extractBaseTripFareFromRide(ride);
  const basePassengerTripFare = extractDiscountedTripFareFromRide(ride);

  const pickupCalc = calculatePickupFeeForDriver(driver, ride.origin, platformPricing, {
    serviceType: 'ride',
  });
  const commission = calculatePlatformCommission(driver, baseTripFare);

  const offerPickupFee = pickupCalc.pickupFee;
  const offerFareAmount = round2(basePassengerTripFare + offerPickupFee);
  const offerOriginalFareAmount =
    ride.originalFareAmount !== undefined || offerPickupFee > 0
      ? round2(baseTripFare + offerPickupFee)
      : undefined;
  const offerDriverEntitlement = round2(baseTripFare + offerPickupFee);

  return {
    fareAmount: offerFareAmount,
    ...(offerOriginalFareAmount !== undefined ? { originalFareAmount: offerOriginalFareAmount } : {}),
    tripFareAmount: baseTripFare,
    pickupFee: offerPickupFee,
    pickupDistanceKm: pickupCalc.pickupDistanceKm,
    pickupDurationMinutes: pickupCalc.pickupDurationMinutes,
    pickupFeeApplied: pickupCalc.pickupFeeApplied,
    driverTotalEntitlement: offerDriverEntitlement,
    platformSubsidyAmount: ride.platformSubsidyAmount || 0,
    platformCommissionRate: commission.platformCommissionRate,
    platformCommissionBaseAmount: commission.platformCommissionBaseAmount,
    platformCommissionAmount: commission.platformCommissionAmount,
  };
}

/**
 * Applies an accepted offer's exact pricing snapshot onto the Ride record.
 * Guarantees the ride uses the exact driver location and pricing snapshot from that offer
 * and prevents any double counting on acceptance.
 */
export function applyOfferPricingSnapshotToRide(
  ride: Ride,
  offer: RideOffer,
  driver?: Pick<DriverProfile, 'subscriptionPlan'> | null
): Partial<Ride> {
  if (ride.serviceType === 'delivery' || offer.serviceType === 'delivery') {
    return {};
  }

  const baseTripFare =
    typeof offer.tripFareAmount === 'number' && Number.isFinite(offer.tripFareAmount)
      ? round2(offer.tripFareAmount)
      : extractBaseTripFareFromRide(ride);

  const pickupFee = round2(sanitizeNonNegative(offer.pickupFee ?? ride.pickupFee, 0));
  const pickupDistanceKm = offer.pickupDistanceKm ?? ride.pickupDistanceKm ?? 0;
  const pickupDurationMinutes = offer.pickupDurationMinutes ?? ride.pickupDurationMinutes ?? 0;
  const pickupFeeApplied = Boolean(offer.pickupFeeApplied ?? pickupFee > 0);

  const fareAmount = round2(offer.fareAmount ?? ride.fareAmount);
  const originalFareAmount =
    offer.originalFareAmount !== undefined
      ? round2(offer.originalFareAmount)
      : ride.originalFareAmount !== undefined
        ? round2(baseTripFare + pickupFee)
        : pickupFee > 0
          ? round2(baseTripFare + pickupFee)
          : undefined;
  const driverTotalEntitlement = round2(
    offer.driverTotalEntitlement ?? round2(baseTripFare + pickupFee)
  );

  const commission =
    typeof offer.platformCommissionRate === 'number' &&
    typeof offer.platformCommissionBaseAmount === 'number' &&
    typeof offer.platformCommissionAmount === 'number'
      ? {
          platformCommissionRate: offer.platformCommissionRate,
          platformCommissionBaseAmount: offer.platformCommissionBaseAmount,
          platformCommissionAmount: offer.platformCommissionAmount,
        }
      : calculatePlatformCommission(driver, baseTripFare);

  return {
    tripFareAmount: baseTripFare,
    pickupFee,
    pickupDistanceKm,
    pickupDurationMinutes,
    pickupFeeApplied,
    fareAmount,
    fareBrl: fareAmount,
    estimatedPrice: fareAmount,
    passengerFareAmount: fareAmount,
    ...(originalFareAmount !== undefined ? { originalFareAmount } : {}),
    driverTotalEntitlement,
    platformCommissionRate: commission.platformCommissionRate,
    platformCommissionBaseAmount: commission.platformCommissionBaseAmount,
    platformCommissionAmount: commission.platformCommissionAmount,
  };
}

/**
 * Strips a driver-specific pickup fee when a driver cancels before IN_PROGRESS and the ride
 * returns to REQUESTED for redispatch, ensuring the next driver's pickup fee is never double-counted.
 */
export function stripPickupFeeForRedispatch(ride: Ride): Partial<Ride> {
  if (ride.serviceType === 'delivery') {
    return {};
  }

  const existingPickup = sanitizeNonNegative(ride.pickupFee, 0);
  const baseTripFare = extractBaseTripFareFromRide(ride);
  const basePassengerTripFare = extractDiscountedTripFareFromRide(ride);

  if (existingPickup <= 0 && !ride.pickupFeeApplied) {
    return {
      platformCommissionRate: undefined,
      platformCommissionBaseAmount: undefined,
      platformCommissionAmount: undefined,
    };
  }

  return {
    tripFareAmount: baseTripFare,
    pickupFee: 0,
    pickupDistanceKm: 0,
    pickupDurationMinutes: 0,
    pickupFeeApplied: false,
    fareAmount: basePassengerTripFare,
    fareBrl: basePassengerTripFare,
    estimatedPrice: basePassengerTripFare,
    passengerFareAmount: basePassengerTripFare,
    ...(ride.originalFareAmount !== undefined ? { originalFareAmount: baseTripFare } : {}),
    driverTotalEntitlement: baseTripFare,
    platformCommissionRate: undefined,
    platformCommissionBaseAmount: undefined,
    platformCommissionAmount: undefined,
  };
}
