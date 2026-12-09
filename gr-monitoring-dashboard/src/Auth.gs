/**
 * Modul Keamanan & Autentikasi Dashboard Online (SHA-256 Hashing)
 * 1. Owner Email Bypass: Email owner yang login Google otomatis masuk tanpa auth selamanya.
 * 2. User & Password Custom (Paten / Tanpa Sesi): Salted SHA-256 hash di ScriptProperties.
 * 3. Temporary Session Token (10 - 15 Menit): SHA-256 hashed token dengan expiry otomatis.
 * Dikelola penuh dari ESB Local Automation Hub (http://127.0.0.1:3000).
 */

function authSha256Hex(input) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input || ''),
    Utilities.Charset.UTF_8
  );
  return bytes
    .map(function (b) {
      const v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    })
    .join('');
}

function authRandomHex(len) {
  const raw = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  return raw.slice(0, len || 24);
}

function authGetOrCreateSigningSecret() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('AUTH_SIGNING_SECRET');
  if (!secret) {
    secret = authRandomHex(48);
    props.setProperty('AUTH_SIGNING_SECRET', secret);
  }
  return secret;
}

function authGetOwnerEmail() {
  const props = PropertiesService.getScriptProperties();
  let owner = String(props.getProperty('AUTH_OWNER_EMAIL') || '').trim().toLowerCase();
  if (!owner) {
    try {
      owner = String(Session.getEffectiveUser().getEmail() || '').trim().toLowerCase();
      if (owner) props.setProperty('AUTH_OWNER_EMAIL', owner);
    } catch (_) {}
  }
  return owner;
}

function authGetActiveUserEmail() {
  try {
    return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

function authIsEnabled() {
  const props = PropertiesService.getScriptProperties();
  return String(props.getProperty('AUTH_ENABLED') || 'false') === 'true';
}

function authGetPermanentSignature() {
  const props = PropertiesService.getScriptProperties();
  const user = String(props.getProperty('AUTH_PERMANENT_USER') || '').trim().toLowerCase();
  const passHash = String(props.getProperty('AUTH_PERMANENT_PASS_HASH') || '').trim();
  if (!user || !passHash) return '';
  return 'PERM:' + authSha256Hex(authGetOrCreateSigningSecret() + '|PERM|' + user + '|' + passHash);
}

function authReadTempTokens() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('AUTH_TEMP_TOKENS');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function authSaveTempTokens(tokens) {
  const now = Date.now();
  const active = (tokens || []).filter(function (t) {
    return t && Number(t.expiresAt || 0) > now;
  });
  PropertiesService.getScriptProperties().setProperty('AUTH_TEMP_TOKENS', JSON.stringify(active));
  return active;
}

/**
 * Verifikasi akses untuk Web App (dipanggil di getInitialAuthStatus & getDashboardData).
 */
function authVerifyAccess(clientToken) {
  const ownerEmail = authGetOwnerEmail();
  const activeEmail = authGetActiveUserEmail();

  // 1. Jika Auth belum diaktifkan -> izinkan langsung
  if (!authIsEnabled()) {
    return {
      authorized: true,
      mode: 'disabled',
      authEnabled: false,
      userLabel: activeEmail || 'Public',
      expiresAt: null
    };
  }

  // 2. Owner Email Bypass (selamanya tanpa auth)
  if (ownerEmail && activeEmail && activeEmail === ownerEmail) {
    return {
      authorized: true,
      mode: 'owner_email',
      authEnabled: true,
      userLabel: activeEmail + ' (Owner)',
      expiresAt: null
    };
  }

  const tok = String(clientToken || '').trim();
  if (!tok) {
    return {
      authorized: false,
      mode: 'none',
      authEnabled: true,
      reason: 'Silakan login dengan Username & Password atau Token Sesi.'
    };
  }

  // 3. Cek Permanent Session Token (paten tanpa batas sesi, otomatis hangus jika password diubah)
  const expectedPerm = authGetPermanentSignature();
  if (expectedPerm && tok === expectedPerm) {
    const permUser = PropertiesService.getScriptProperties().getProperty('AUTH_PERMANENT_USER') || 'Admin';
    return {
      authorized: true,
      mode: 'permanent',
      authEnabled: true,
      userLabel: permUser,
      expiresAt: null
    };
  }

  // 4. Cek Temporary Session Token (10 - 15 Menit)
  const activeTokens = authSaveTempTokens(authReadTempTokens());
  const tokHash = authSha256Hex(authGetOrCreateSigningSecret() + '|TEMP|' + tok.toUpperCase());
  const now = Date.now();
  for (let i = 0; i < activeTokens.length; i++) {
    const item = activeTokens[i];
    if (item.hash === tokHash && Number(item.expiresAt) > now) {
      return {
        authorized: true,
        mode: 'temp_token',
        authEnabled: true,
        userLabel: (item.label || 'Sesi Tamu') + ' (Token)',
        expiresAt: Number(item.expiresAt)
      };
    }
  }

  return {
    authorized: false,
    mode: 'expired_or_invalid',
    authEnabled: true,
    reason: 'Sesi atau token sudah kedaluwarsa / tidak valid. Silakan login kembali.'
  };
}

/**
 * Dipanggil oleh Dashboard Online (google.script.run) saat halaman pertama kali dibuka.
 */
function authCheckSession(clientToken) {
  return JSON.parse(JSON.stringify(authVerifyAccess(clientToken)));
}

/**
 * Login via Username & Password Paten dari Dashboard Online.
 */
function authLoginWithPassword(username, password) {
  const props = PropertiesService.getScriptProperties();
  const savedUser = String(props.getProperty('AUTH_PERMANENT_USER') || '').trim().toLowerCase();
  const savedHash = String(props.getProperty('AUTH_PERMANENT_PASS_HASH') || '').trim();
  const savedSalt = String(props.getProperty('AUTH_PERMANENT_SALT') || '').trim();

  if (!savedUser || !savedHash) {
    return { ok: false, error: 'Username & Password belum diatur di Local Automation Hub (localhost:3000).' };
  }

  const inUser = String(username || '').trim().toLowerCase();
  const inPass = String(password || '');
  const computed = authSha256Hex(savedSalt + ':' + inPass);

  if (inUser !== savedUser || computed !== savedHash) {
    return { ok: false, error: 'Username atau Password salah.' };
  }

  const permToken = authGetPermanentSignature();
  return {
    ok: true,
    mode: 'permanent',
    sessionToken: permToken,
    userLabel: props.getProperty('AUTH_PERMANENT_USER') || 'Admin',
    expiresAt: null
  };
}

/**
 * Login via Temporary Token (10 - 15 Menit) dari Dashboard Online.
 */
function authLoginWithTempToken(rawToken) {
  const cleaned = String(rawToken || '').trim().toUpperCase();
  if (!cleaned) {
    return { ok: false, error: 'Masukkan kode token sesi terlebih dahulu.' };
  }
  const check = authVerifyAccess(cleaned);
  if (!check.authorized) {
    return { ok: false, error: 'Token tidak valid atau sudah melewati batas waktu 10-15 menit.' };
  }
  return {
    ok: true,
    mode: check.mode,
    sessionToken: cleaned,
    userLabel: check.userLabel,
    expiresAt: check.expiresAt
  };
}

/**
 * ==================== API ADMIN (DARI LOCALHOST:3000 VIA API_TOKEN) ====================
 */
function authAdminGetStatus() {
  const props = PropertiesService.getScriptProperties();
  const activeTokens = authSaveTempTokens(authReadTempTokens());
  const now = Date.now();

  return {
    ok: true,
    authEnabled: authIsEnabled(),
    ownerEmail: authGetOwnerEmail(),
    permanentUser: String(props.getProperty('AUTH_PERMANENT_USER') || ''),
    hasPermanentPassword: Boolean(props.getProperty('AUTH_PERMANENT_PASS_HASH')),
    activeTokens: activeTokens.map(function (t) {
      return {
        id: t.id,
        label: t.label || 'Sesi Tamu',
        ttlMinutes: t.ttlMinutes,
        createdAt: t.createdAt,
        expiresAt: t.expiresAt,
        remainingSec: Math.max(0, Math.floor((Number(t.expiresAt) - now) / 1000))
      };
    })
  };
}

function authAdminSaveConfig(payload) {
  const props = PropertiesService.getScriptProperties();
  const p = payload || {};

  if (typeof p.authEnabled === 'boolean') {
    props.setProperty('AUTH_ENABLED', p.authEnabled ? 'true' : 'false');
  }

  if (typeof p.ownerEmail === 'string' && p.ownerEmail.trim()) {
    props.setProperty('AUTH_OWNER_EMAIL', p.ownerEmail.trim().toLowerCase());
  }

  if (typeof p.username === 'string' && p.username.trim()) {
    props.setProperty('AUTH_PERMANENT_USER', p.username.trim());
  }

  if (typeof p.password === 'string' && p.password.length > 0) {
    if (p.password.length < 4) {
      throw new Error('Password minimal 4 karakter.');
    }
    const salt = authRandomHex(24);
    const hash = authSha256Hex(salt + ':' + p.password);
    props.setProperty('AUTH_PERMANENT_SALT', salt);
    props.setProperty('AUTH_PERMANENT_PASS_HASH', hash);
    // Otomatis aktifkan auth saat user pertama kali menyetel password jika tidak eksplisit dimatikan
    if (p.authEnabled === undefined) {
      props.setProperty('AUTH_ENABLED', 'true');
    }
  }

  return authAdminGetStatus();
}

function authAdminGenerateTempToken(payload) {
  const p = payload || {};
  let ttl = Number(p.ttlMinutes || 15);
  if (!Number.isFinite(ttl) || ttl < 10) ttl = 10;
  if (ttl > 15) ttl = 15;

  const label = String(p.label || 'Sesi Tamu').trim().slice(0, 40);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const randHex = authRandomHex(32);
  let code = '';
  for (let i = 0; i < 12; i++) {
    const byteVal = parseInt(randHex.slice(i * 2, i * 2 + 2), 16);
    code += alphabet[byteVal % alphabet.length];
  }
  const plainToken = 'ESB-' + code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12);
  const tokenHash = authSha256Hex(authGetOrCreateSigningSecret() + '|TEMP|' + plainToken);

  const now = Date.now();
  const expiresAt = now + ttl * 60 * 1000;
  const id = 'TOK-' + String(now).slice(-6) + '-' + authRandomHex(4).toUpperCase();

  const existing = authSaveTempTokens(authReadTempTokens());
  existing.unshift({
    id: id,
    label: label,
    hash: tokenHash,
    ttlMinutes: ttl,
    createdAt: nowWibString(),
    expiresAt: expiresAt
  });
  authSaveTempTokens(existing);

  // Otomatis aktifkan auth saat generate token jika sebelumnya belum aktif
  PropertiesService.getScriptProperties().setProperty('AUTH_ENABLED', 'true');

  const status = authAdminGetStatus();
  return {
    ok: true,
    generatedToken: plainToken,
    id: id,
    label: label,
    ttlMinutes: ttl,
    expiresAt: expiresAt,
    status: status
  };
}

function authAdminRevokeToken(tokenId) {
  const id = String(tokenId || '').trim();
  const existing = authReadTempTokens();
  const filtered = existing.filter(function (t) {
    if (id === 'ALL') return false;
    return t.id !== id;
  });
  authSaveTempTokens(filtered);
  return authAdminGetStatus();
}

