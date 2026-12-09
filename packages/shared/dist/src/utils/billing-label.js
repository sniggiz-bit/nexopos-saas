"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.neutralBillingText = neutralBillingText;
/** Neutral presentation for older support content and audit records. Stored data is preserved. */
function neutralBillingText(value) {
    return value
        .replace(/https?:\/\/(?:[\w-]+\.)?lioren\.(?:cl|enterprises)[^\s<>]*/gi, 'servicio de facturación')
        .replace(/\b(con|en|de|por|a|desde)\s+lioren\b/gi, (_match, preposition) => preposition.toLowerCase() === 'de' ? 'del servicio de facturación' : preposition.toLowerCase() === 'a' ? 'al servicio de facturación' : preposition + ' el servicio de facturación')
        .replace(/\blioren\b/gi, 'servicio de facturación')
        .replace(/lioren/gi, 'billing');
}
