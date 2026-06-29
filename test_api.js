import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

const PORT = process.env.PORT || 3001;
const BASE_URL = `http://localhost:${PORT}`;
const API_KEY = process.env.SERVER_SECRET_KEY || 'huy_xuan_nguyen_2026_secret_token_@@';

console.log('--- STARTING STORAGE SERVICE TESTS ---');
console.log(`Target URL: ${BASE_URL}`);
console.log(`API Key to test: ${API_KEY}`);

async function runTests() {
  let failed = false;

  // Helper assertions
  const assert = (condition, message) => {
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      failed = true;
    } else {
      console.log(`✅ PASS: ${message}`);
    }
  };

  // Test 1: Public Health Check
  try {
    const res = await fetch(`${BASE_URL}/health`);
    assert(res.status === 200, 'Health check should return status 200');
    const json = await res.json();
    assert(json.status === 'OK', 'Health check body should contain status "OK"');
  } catch (err) {
    assert(false, `Health check request failed: ${err.message}`);
  }

  // Test 2: Missing API Key
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/presigned-url?fileName=test.png`);
    assert(res.status === 401, 'Missing API Key should return status 401');
    const json = await res.json();
    assert(json.error === 'Unauthorized', 'Missing API Key response error should be "Unauthorized"');
  } catch (err) {
    assert(false, `Missing API Key request failed: ${err.message}`);
  }

  // Test 3: Invalid API Key
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/presigned-url?fileName=test.png`, {
      headers: { 'X-API-Key': 'wrong_key_here' }
    });
    assert(res.status === 401, 'Invalid API Key should return status 401');
    const json = await res.json();
    assert(json.message === 'Invalid X-API-Key value.', 'Invalid API Key response message check');
  } catch (err) {
    assert(false, `Invalid API Key request failed: ${err.message}`);
  }

  // Test 4: Missing fileName Query Param
  try {
    const res = await fetch(`${BASE_URL}/api/v1/internal/presigned-url`, {
      headers: { 'X-API-Key': API_KEY }
    });
    assert(res.status === 400, 'Missing fileName parameter should return status 400');
    const json = await res.json();
    assert(json.error === 'Bad Request', 'Missing parameter response error should be "Bad Request"');
  } catch (err) {
    assert(false, `Missing fileName parameter request failed: ${err.message}`);
  }

  // Test 5: Successful Presigned URL Generation
  let presignedUrl = null;
  let fileNameOnStorage = null;
  let signedContentType = null;
  try {
    const testFileName = 'document-profile.pdf';
    const res = await fetch(`${BASE_URL}/api/v1/internal/presigned-url?fileName=${testFileName}`, {
      headers: { 'X-API-Key': API_KEY }
    });
    assert(res.status === 200, 'Correct API Key and fileName should return status 200');
    const json = await res.json();
    assert(json.uploadUrl !== undefined, 'Response should contain "uploadUrl"');
    assert(json.fileNameOnStorage !== undefined, 'Response should contain "fileNameOnStorage"');
    assert(json.contentType === 'application/pdf', 'Response should contain correct auto-detected contentType');
    assert(json.fileNameOnStorage.endsWith('.pdf'), 'fileNameOnStorage should preserve file extension');
    assert(json.fileNameOnStorage.length > 36, 'fileNameOnStorage should be longer than a raw UUID');
    
    presignedUrl = json.uploadUrl;
    fileNameOnStorage = json.fileNameOnStorage;
    signedContentType = json.contentType;
    console.log(`Presigned URL generated: ${presignedUrl}`);
    console.log(`File Name on Storage: ${fileNameOnStorage}`);
    console.log(`Signed Content-Type: ${signedContentType}`);
  } catch (err) {
    assert(false, `Presigned URL generation request failed: ${err.message}`);
  }

  // Test 6: Try upload to generated URL (Only if presignedUrl is valid)
  if (presignedUrl) {
    try {
      console.log('Testing upload to MinIO via PUT using the presigned URL...');
      const dummyContent = 'Hello MinIO! Test upload from microservice test script.';
      const uploadRes = await fetch(presignedUrl, {
        method: 'PUT',
        body: dummyContent,
        headers: {
          'Content-Type': signedContentType
        }
      });
      if (uploadRes.status === 200) {
        assert(true, 'Upload to MinIO was successful (HTTP 200)');
      } else {
        console.warn(`⚠️ Warning: Upload to MinIO returned status ${uploadRes.status}. This is normal if MinIO is not running or the bucket is not created.`);
      }
    } catch (err) {
      console.warn(`⚠️ Warning: Upload attempt to MinIO failed. Error: ${err.message}. This is normal if MinIO is not running.`);
    }
  }

  if (failed) {
    console.error('--- SOME TESTS FAILED ---');
  } else {
    console.log('--- ALL API FUNCTIONAL TESTS PASSED SUCCESSFULLY ---');
  }
}

runTests();
