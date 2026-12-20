import { FAMILY_CODES } from '../types.js';
import {
  validateEip155NetworkRef,
  validateEip155Scheme1Anchor,
  validateEip155Scheme1Asset,
  validateEip155Scheme1Destination,
} from './eip155.js';
import {
  validateNearNetworkRef,
  validateNearScheme1Anchor,
  validateNearScheme1Asset,
  validateNearScheme1Destination,
} from './near.js';
import {
  validateSolanaNetworkRef,
  validateSolanaScheme1Anchor,
  validateSolanaScheme1Asset,
  validateSolanaScheme1Destination,
} from './solana.js';
import {
  validateSuiNetworkRef,
  validateSuiScheme1Anchor,
  validateSuiScheme1Asset,
  validateSuiScheme1Destination,
} from './sui.js';
import {
  validateTronNetworkRef,
  validateTronScheme1Anchor,
  validateTronScheme1Asset,
  validateTronScheme1Destination,
} from './tron.js';
import {
  validateTvmNetworkRef,
  validateTvmScheme1Anchor,
  validateTvmScheme1Asset,
  validateTvmScheme1Destination,
} from './tvm.js';

export interface SchemeFieldValidator {
  readonly validateAnchor: (bytes: Uint8Array) => void;
  readonly validateDestination: (bytes: Uint8Array) => void;
  readonly validateAsset: (bytes: Uint8Array) => void;
}

export interface FamilyFieldValidator {
  readonly validateNetworkRef: (bytes: Uint8Array) => void;
  readonly schemes: Readonly<Record<number, SchemeFieldValidator>>;
}

export const FAMILY_VALIDATORS: Readonly<Record<number, FamilyFieldValidator>> = {
  [FAMILY_CODES.eip155]: {
    validateNetworkRef: validateEip155NetworkRef,
    schemes: {
      1: {
        validateAnchor: validateEip155Scheme1Anchor,
        validateDestination: validateEip155Scheme1Destination,
        validateAsset: validateEip155Scheme1Asset,
      },
    },
  },
  [FAMILY_CODES.tron]: {
    validateNetworkRef: validateTronNetworkRef,
    schemes: {
      1: {
        validateAnchor: validateTronScheme1Anchor,
        validateDestination: validateTronScheme1Destination,
        validateAsset: validateTronScheme1Asset,
      },
    },
  },
  [FAMILY_CODES.solana]: {
    validateNetworkRef: validateSolanaNetworkRef,
    schemes: {
      1: {
        validateAnchor: validateSolanaScheme1Anchor,
        validateDestination: validateSolanaScheme1Destination,
        validateAsset: validateSolanaScheme1Asset,
      },
    },
  },
  [FAMILY_CODES.tvm]: {
    validateNetworkRef: validateTvmNetworkRef,
    schemes: {
      1: {
        validateAnchor: validateTvmScheme1Anchor,
        validateDestination: validateTvmScheme1Destination,
        validateAsset: validateTvmScheme1Asset,
      },
    },
  },
  [FAMILY_CODES.sui]: {
    validateNetworkRef: validateSuiNetworkRef,
    schemes: {
      1: {
        validateAnchor: validateSuiScheme1Anchor,
        validateDestination: validateSuiScheme1Destination,
        validateAsset: validateSuiScheme1Asset,
      },
    },
  },
  [FAMILY_CODES.near]: {
    validateNetworkRef: validateNearNetworkRef,
    schemes: {
      1: {
        validateAnchor: validateNearScheme1Anchor,
        validateDestination: validateNearScheme1Destination,
        validateAsset: validateNearScheme1Asset,
      },
    },
  },
};
