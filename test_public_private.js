import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

const PORT = process.env.PORT || 8080;
const BASE_URL = `http://localhost:${PORT}`;
const API_KEY = process.env.SERVER_SECRET_KEY || 'huy_xuan_nguyen_2026_secret_token_@@';

console.log('--- STARTING PUBLIC/PRIVATE FUNCTIONAL TESTS ---');
console.log(`Target URL: ${BASE_URL}`);
console.log(`API Key to test: ${API_KEY}`);

async function runTests() {
  let failed = false;

  const assert = (condition, message) => {
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      failed = true;
    } else {
      console.log(`✅ PASS: ${message}`);
    }
  };

  // Test 1: Generate batch upload URLs (1 Private, 1 Public)
  let slots = [];
  try {
    const payload = {
      files: [
        { fileName: 'private_test.txt', isPublic: false },
        { fileName: 'public_test.txt', isPublic: true }
      ]
    };
    const res = await fetch(`${BASE_URL}/api/v1/internal/presigned-urls`, {
      method: 'POST',
      headers: {
        'X-API-Key': API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    assert(res.status === 200, 'Batch URL generation should return status 200');
    const json = await res.json();
    assert(json.count === 2, 'Should return exactly 2 upload slots');
    slots = json.files;

    if (slots.length === 2) {
      // Slot 1: Private file
      assert(slots[0].isPublic === false, 'Slot 0 should have isPublic = false');
      assert(slots[0].fileNameOnStorage.startsWith('tenants/'), 'Slot 0 storage key should start with "tenants/"');

      // Slot 2: Public file
      assert(slots[1].isPublic === true, 'Slot 1 should have isPublic = true');
      assert(slots[1].fileNameOnStorage.startsWith('public/tenants/'), 'Slot 1 storage key should start with "public/tenants/"');
    }
  } catch (err) {
    assert(false, `Batch upload request failed: ${err.message}`);
  }

  if (slots.length < 2) {
    console.error('⚠️ Skipping upload and download tests because slots generation failed.');
    return;
  }

  // Test 2: Upload content to both URLs via PUT
  try {
    console.log('Uploading content to MinIO for both private and public files...');
    const upload1 = await fetch(slots[0].uploadUrl, {
      method: 'PUT',
      body: 'This is a private file content.',
      headers: { 'Content-Type': slots[0].contentType }
    });
    assert(upload1.status === 200, 'Private file upload should return status 200');

    const upload2 = await fetch(slots[1].uploadUrl, {
      method: 'PUT',
      body: 'This is a public file content.',
      headers: { 'Content-Type': slots[1].contentType }
    });
    assert(upload2.status === 200, 'Public file upload should return status 200');
  } catch (err) {
    console.warn(`⚠️ Warning: Upload to MinIO failed: ${err.message}. (Normal if MinIO is not accessible)`);
  }

  // Test 3: Confirm both uploads
  try {
    const fileIds = slots.map(s => s.fileId);
    const res = await fetch(`${BASE_URL}/api/v1/internal/files/confirm`, {
      method: 'POST',
      headers: {
        'X-API-Key': API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fileIds })
    });
    assert(res.status === 200, 'Confirm endpoint should return status 200');
    const json = await res.json();
    console.log('Confirm response:', json);
  } catch (err) {
    assert(false, `Confirm request failed: ${err.message}`);
  }

  // Test 4: Get download URL for Private file
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/files/${slots[0].fileId}/download-url`, {
      headers: { 'X-API-Key': API_KEY }
    });
    assert(res.status === 200, 'Download URL for private file should return status 200');
    const json = await res.json();
    assert(json.expiresIn === 300, 'Private file download URL should expire in 300 seconds');
    assert(json.downloadUrl.includes('X-Amz-Signature') || json.downloadUrl.includes('Signature'), 'Private file download URL should be signed');
    console.log('Private Download URL:', json.downloadUrl);
  } catch (err) {
    assert(false, `Private download URL request failed: ${err.message}`);
  }

  // Test 5: Get download URL for Public file
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/files/${slots[1].fileId}/download-url`, {
      headers: { 'X-API-Key': API_KEY }
    });
    assert(res.status === 200, 'Download URL for public file should return status 200');
    const json = await res.json();
    assert(json.expiresIn === null, 'Public file download URL should have expiresIn = null');
    assert(!json.downloadUrl.includes('X-Amz-Signature') && !json.downloadUrl.includes('Signature'), 'Public file download URL should NOT be signed');
    console.log('Public Download URL:', json.downloadUrl);
    
    // Optional: test if public URL can be accessed anonymously without headers
    try {
      const publicRes = await fetch(json.downloadUrl);
      assert(publicRes.status === 200, 'Anonymous GET on public URL should return 200 OK');
      const text = await publicRes.text();
      assert(text === 'This is a public file content.', 'Public file content should match uploaded content');
    } catch (err) {
      console.warn(`⚠️ Warning: Anonymous fetch of public URL failed: ${err.message}`);
    }
  } catch (err) {
    assert(false, `Public download URL request failed: ${err.message}`);
  }

  // Test 6: Get download URL for Public file with download=true
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/files/${slots[1].fileId}/download-url?download=true`, {
      headers: { 'X-API-Key': API_KEY }
    });
    assert(res.status === 200, 'Download URL with ?download=true should return status 200');
    const json = await res.json();
    assert(json.expiresIn === 300, 'Forced download should return a signed URL expiring in 300s');
    assert(json.downloadUrl.includes('X-Amz-Signature') || json.downloadUrl.includes('Signature'), 'Forced download URL should be signed');
    assert(json.disposition === 'attachment', 'Forced download disposition should be "attachment"');
    console.log('Public Download URL (Forced download):', json.downloadUrl);
  } catch (err) {
    assert(false, `Public forced download URL request failed: ${err.message}`);
  }

  if (failed) {
    console.error('--- SOME TESTS FAILED ---');
  } else {
    console.log('--- ALL PUBLIC/PRIVATE API TESTS PASSED ---');
  }
}

runTests();
