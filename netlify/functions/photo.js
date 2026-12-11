// Serves photos uploaded through Manage, which are stored in Netlify Blobs.
//   GET /.netlify/functions/photo?key=<blob key>
const { getPhoto } = require('./store');

exports.handler = async (event) => {
  try {
    const key = (event.queryStringParameters || {}).key || '';
    if (!key || key.includes('..') || key.includes('/')) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'A valid photo key is required.' }) };
    }
    const photo = await getPhoto(key);
    if (!photo) {
      return { statusCode: 404, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'Photo not found.' }) };
    }
    return {
      statusCode: 200,
      headers: {
        'Content-Type': photo.contentType,
        'Cache-Control': 'public, max-age=86400',
      },
      body: photo.buffer.toString('base64'),
      isBase64Encoded: true,
    };
  } catch (e) {
    console.error('Photo error:', e);
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'Server error.' }) };
  }
};
