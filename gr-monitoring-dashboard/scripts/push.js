const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const projectDir = path.resolve(__dirname, '..');
const envPath = path.resolve(projectDir, '../esb-gr-scraper/.env');

function extractDeploymentIdFromEnv() {
  if (!fs.existsSync(envPath)) return null;
  const content = fs.readFileSync(envPath, 'utf8');
  const match = content.match(/\/macros\/s\/([A-Za-z0-9_-]+)\/exec/);
  return match ? match[1] : null;
}

console.log('1. Pushing Apps Script files via Clasp...');
execSync('npx clasp push --force', { cwd: projectDir, stdio: 'inherit' });

const deploymentId = extractDeploymentIdFromEnv();
if (deploymentId) {
  console.log(`2. Redeploying active Web App (${deploymentId.slice(0, 14)}...)...`);
  execSync(`npx clasp redeploy ${deploymentId} -d "Dashboard ESB"`, {
    cwd: projectDir,
    stdio: 'inherit'
  });
} else {
  console.log('Catatan: APPS_SCRIPT_URL belum diisi di esb-gr-scraper/.env, lewati auto-redeploy.');
}

