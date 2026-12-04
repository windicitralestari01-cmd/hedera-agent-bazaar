/**
 * Hedera Agent Bazaar — negotiation engine (pure logic, no I/O).
 *
 * Buyer opens with an offer. Seller rules:
 *  - offer >= list price  → accept at LIST price (buyer overpaid, seller keeps the ask)
 *  - offer >= floor       → counter at the midpoint between offer and list
 *  - offer < floor        → counter at the floor (take-it-or-leave-it)
 *  - after MAX_ROUNDS counters with no acceptance → rejected
 *
 * The buyer "accepts" a counter by re-offering at or above the counter price.
 * Acceptance mints an order at the agreed price.
 */

import type { Service } from './catalog.js';

export const MAX_ROUNDS = 3;

export type NegotiationOutcome =
  | {
      status: 'accepted';
      agreedPriceTinybars: number;
      round: number;
      message: string;
    }
  | {
      status: 'counter';
      counterPriceTinybars: number;
      round: number;
      roundsLeft: number;
      message: string;
    }
  | { status: 'rejected'; round: number; message: string };

export interface NegotiationInput {
  service: Service;
  /** Buyer's offer, tinybars. Must be a positive integer. */
  offerTinybars: number;
  /** 1-based round number (1 = opening offer). */
  round: number;
  /** Price the seller countered at last round, if any (buyer accepts by meeting it). */
  lastCounterTinybars?: number;
}

export function negotiate(input: NegotiationInput): NegotiationOutcome {
  const { service, offerTinybars, round, lastCounterTinybars } = input;

  if (!Number.isInteger(offerTinybars) || offerTinybars <= 0) {
    return {
      status: 'rejected',
      round,
      message: 'Offer must be a positive integer amount of tinybars.',
    };
  }
  if (round > MAX_ROUNDS) {
    return {
      status: 'rejected',
      round,
      message: `Negotiation closed after ${MAX_ROUNDS} rounds without agreement.`,
    };
  }

  // Buyer meets (or beats) the last counter → deal at the counter price.
  if (lastCounterTinybars !== undefined && offerTinybars >= lastCounterTinybars) {
    return {
      status: 'accepted',
      agreedPriceTinybars: lastCounterTinybars,
      round,
      message: `Deal — buyer accepted the counter at ${lastCounterTinybars} tinybars.`,
    };
  }

  // Buyer meets the list price → deal at list.
  if (offerTinybars >= service.listPriceTinybars) {
    return {
      status: 'accepted',
      agreedPriceTinybars: service.listPriceTinybars,
      round,
      message: `Deal at list price ${service.listPriceTinybars} tinybars.`,
    };
  }

  // Out of rounds: the seller will not counter again.
  if (round >= MAX_ROUNDS) {
    return {
      status: 'rejected',
      round,
      message: `No deal — final round reached. List is ${service.listPriceTinybars} tinybars, floor is ${service.floorTinybars}.`,
    };
  }

  // Counter: below the floor → take-it-or-leave-it at the floor.
  // Otherwise the midpoint between offer and list.
  const counter =
    offerTinybars < service.floorTinybars
      ? service.floorTinybars
      : Math.ceil((offerTinybars + service.listPriceTinybars) / 2);
  const roundsLeft = MAX_ROUNDS - round;
  const message =
    offerTinybars < service.floorTinybars
      ? `Offer below floor (${service.floorTinybars} tinybars). Seller counters at the floor.`
      : `Seller counters at ${counter} tinybars (list ${service.listPriceTinybars}).`;

  return { status: 'counter', counterPriceTinybars: counter, round, roundsLeft, message };
}
