const isProduction = () => process.env.NODE_ENV === 'production';

const getBaseOptions = () => {
  const isProd = isProduction();

  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  };
};

// Access token cookie lifetime - Default: 15 minutes
const getTokenMinutes = () => parseInt(process.env.COOKIE_EXPIRATION, 10) || 15;

// Refresh token cookie lifetime - Default: 7 days (10080 minutes)
const getRefreshTokenDays = () => parseInt(process.env.COOKIE_REFRESH_EXPIRATION, 10) || 7;

exports.getCookieOptionsForToken = () => {
  // Cookie expires after 15 minutes by default
  const maxAge = getTokenMinutes() * 60 * 1000;

  return {
    ...getBaseOptions(),
    maxAge,
    expires: new Date(Date.now() + maxAge),
  };
};

exports.getCookieOptionsForRefreshToken = () => {
  // Cookie expires after 7 days (10080 minutes) by default
  const maxAge = getRefreshTokenDays() * 24 * 60 * 60 * 1000;

  return {
    ...getBaseOptions(),
    maxAge,
    expires: new Date(Date.now() + maxAge),
  };
};

exports.getClearCookieOptions = () => ({
  ...getBaseOptions(),
  // Cookie expires immediately - Used during logout
  maxAge: 0,
  expires: new Date(0),
});
