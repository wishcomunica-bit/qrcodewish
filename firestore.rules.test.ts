import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * Static structural & policy verification suite for firestore.rules
 * corresponding to the "Dirty Dozen" adversarial payloads in security_spec.md.
 */
const rulesPath = fs.existsSync('firestore.rules') ? 'firestore.rules' : 'DRAFT_firestore.rules';
const rules = fs.readFileSync(rulesPath, 'utf8');

test('Global default-deny safety net is present', () => {
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Rules enforce rules_version 2 and verified email on writes', () => {
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
});

test('All blueprint collections are explicitly matched', () => {
  const requiredCollections = [
    'match /authorizedUsers/{email}',
    'match /users/{userId}',
    'match /qrCodes/{qrId}',
    'match /publicRedirects/{slug}',
    'match /usedSlugs/{slug}',
    'match /qrScanCounters/{slug}',
    'match /logos/{logoId}',
    'match /redirectHistory/{historyId}',
    'match /scanEvents/{eventId}',
    'match /activityLogs/{logId}',
  ];
  for (const col of requiredCollections) {
    assert.ok(rules.includes(col), `Missing rule block for ${col}`);
  }
});

test('Email allowlist enforces verified email lookup and blocks client writes or enumeration on authorizedUsers', () => {
  assert.match(rules, /function normalizedAuthEmail\(\)\s*\{\s*return request\.auth\.token\.email\.lower\(\);\s*\}/);
  assert.match(
    rules,
    /function isAuthorizedUser\(\)[\s\S]*?authorizedUsers\/\$\(normalizedAuthEmail\(\)\)[\s\S]*?\.data\.active == true/
  );
  assert.match(
    rules,
    /match \/authorizedUsers\/\{email\}[\s\S]*?allow get: if isVerifiedUser\(\)[\s\S]*?email == normalizedAuthEmail\(\);[\s\S]*?allow list: if false;[\s\S]*?allow create, update, delete: if false;/
  );
  assert.match(rules, /incoming\(\)\.email\.lower\(\) == normalizedAuthEmail\(\)/);
  assert.match(rules, /incoming\(\)\.email == existing\(\)\.email/);
});

test('All protected collections enforce isAuthorizedUser() instead of raw isSignedIn()', () => {
  assert.match(rules, /function isOwner\(userId\)\s*\{\s*return isAuthorizedUser\(\) && request\.auth\.uid == userId;\s*\}/);
  // Ensure no collection rule uses raw isSignedIn() for access
  assert.doesNotMatch(rules, /allow (get|list|read|create|update|delete):[^\n]*\bisSignedIn\(\)/);
  // Ensure no collection other than /authorizedUsers/{email} uses isVerifiedUser() directly
  const withoutAllowlistBlock = rules.replace(/match \/authorizedUsers\/\{email\}[\s\S]*?\n    \}/, '');
  assert.doesNotMatch(withoutAllowlistBlock, /allow (get|list|read|create|update|delete):[^\n]*\bisVerifiedUser\(\)/);
});

test('Public redirect prevents list enumeration and enforces safe http/https URLs', () => {
  assert.match(rules, /match \/publicRedirects\/\{slug\}[\s\S]*?allow list: if false;/);
  assert.match(rules, /function isSafeTargetUrl\(url\)/);
  assert.ok(rules.includes("^https?://[^\\\\s]+$"), 'Missing safe http/https regex guard');
  assert.ok(
    rules.includes("affectedKeys().hasOnly(['status', 'targetUrl', 'updatedAt'])"),
    'Missing atomic status+targetUrl update gate for scrubbing disabled redirect destinations'
  );
});

test('QR codes enforce atomic batch sync, immutable slug, and terminal archived lock', () => {
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/publicRedirects\/\$\(incoming\(\)\.slug\)\)/);
  assert.match(rules, /existsAfter\(\/databases\/\$\(database\)\/documents\/usedSlugs\/\$\(incoming\(\)\.slug\)\)/);
  assert.match(rules, /incoming\(\)\.slug == existing\(\)\.slug/);
  assert.match(rules, /existing\(\)\.status != 'archived'/);
});

test('Scan counter restricts public updates strictly to +1 atomic increment', () => {
  assert.match(rules, /incoming\(\)\.totalScans == existing\(\)\.totalScans \+ 1/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['totalScans', 'lastScannedAt'\]\)/);
});

test('No blanket authenticated list reads exist', () => {
  assert.doesNotMatch(rules, /allow list:\s*if\s*isSignedIn\(\)\s*;/);
  assert.doesNotMatch(rules, /allow read:\s*if\s*isSignedIn\(\)\s*;/);
  assert.doesNotMatch(rules, /allow list:\s*if\s*isAuthorizedUser\(\)\s*;/);
});

test('Appearance validator strictly constrains moduleThickness enum while preserving legacy QR docs', () => {
  assert.ok(rules.includes("'moduleThickness'"), 'Missing moduleThickness in isValidAppearance allowlist');
  assert.ok(
    rules.includes("(!('moduleThickness' in app) || app.moduleThickness == 'standard' || app.moduleThickness == 'reinforced' || app.moduleThickness == 'extra_reinforced')"),
    'Missing strict enum validation and backward compatibility guard for moduleThickness'
  );
});

test('Scan experience validator enforces strict bounds, mode enum, and backward compatibility', () => {
  assert.match(rules, /function isValidScanExperience\(exp\)/);
  assert.ok(rules.includes("(exp.mode == 'direct' || exp.mode == 'interstitial')"));
  assert.ok(rules.includes("exp.autoRedirectSeconds is int && exp.autoRedirectSeconds >= 1 && exp.autoRedirectSeconds <= 15"));
  assert.ok(rules.includes("(!('scanExperience' in data) || isValidScanExperience(data.scanExperience))"));
  assert.ok(rules.includes("affectedKeys().hasOnly(['scanExperience', 'updatedAt'])"));
});

test('Rules contain zero hardcoded email addresses and enforce strict allowlist-only access', () => {
  assert.doesNotMatch(rules, /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  assert.match(
    rules,
    /function isAuthorizedUser\(\)\s*\{\s*return isVerifiedUser\(\)\s*&& hasExplicitAuthDoc\(\)\s*&& get\(\/databases\/\$\(database\)\/documents\/authorizedUsers\/\$\(normalizedAuthEmail\(\)\)\)\.data\.active == true;\s*\}/
  );
});

test('Public redirect omits mandatory productName and analytics writes require active status + strict eventId format', () => {
  assert.ok(
    rules.includes("data.keys().hasAll(['slug', 'qrId', 'ownerId', 'targetUrl', 'status', 'updatedAt'])"),
    'publicRedirects must not require productName'
  );
  assert.ok(
    rules.includes("(!('productName' in data) || (data.productName is string && data.productName.size() <= 140))"),
    'publicRedirects must keep productName optional for backward compatibility'
  );
  assert.ok(rules.includes('request.time > existing().lastScannedAt'));
  assert.ok(rules.includes("get(/databases/$(database)/documents/publicRedirects/$(slug)).data.status == 'active'"));
  assert.ok(rules.includes("eventId.matches('^scan_[a-f0-9]{20}$')"));
  assert.ok(
    rules.includes("get(/databases/$(database)/documents/publicRedirects/$(incoming().slug)).data.status == 'active'")
  );
});

