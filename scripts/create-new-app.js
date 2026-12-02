#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as prettier from 'prettier';
import {
  ROOT_DIR,
  copyTemplateDir,
  log,
  registerWorkspace,
  remindDevVolumesMount,
} from './lib/template-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, 'templates', 'app');
// The real repo root, even when ADS_GENERATOR_ROOT points the output at a temp dir: the root
// package.json and .prettierrc are the sources of truth for engines.node and formatting.
const REPO_ROOT = path.resolve(__dirname, '..');

// Template metadata: features list drives the HomePage render, description
// shows in CLI help + HomePage banner. Dependency lists live inside each
// template's own package.json (no need to keep two sources of truth).
const TEMPLATES = {
  minimal: {
    name: 'Minimal',
    description: 'Basic React app with routing',
    features: ['Basic Routing', 'Vanilla Extract'],
  },
  standard: {
    name: 'Standard',
    description: 'Full-featured app with data fetching and analytics',
    features: ['React Query', 'API Service', 'Analytics', 'Error Boundaries'],
  },
  enterprise: {
    name: 'Enterprise',
    description: 'Complete enterprise app with all features',
    features: [
      'React Query',
      'API Service',
      'Feature Flags',
      'Notifications',
      'Permissions',
      'A/B Testing',
    ],
  },
};

function parseArguments(argv) {
  const args = argv.slice(2);
  let appName = null;
  let template = 'standard';
  let overwrite = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--template' && i + 1 < args.length) {
      template = args[i + 1];
      i++;
    } else if (args[i] === '--overwrite') {
      overwrite = true;
    } else if (args[i] === '--help' || args[i] === '-h') {
      showHelp();
      process.exit(0);
    } else if (!appName) {
      appName = args[i];
    } else if (appName && !args[i].startsWith('--')) {
      template = args[i];
    }
  }

  return { appName, template, overwrite };
}

function showHelp() {
  log('🚀 @adopt-dont-shop App Generator', 'bright');
  log('', 'reset');
  log('Usage:', 'cyan');
  log('  pnpm new-app <app-name> [--template <template>]', 'yellow');
  log('', 'reset');
  log('Templates:', 'cyan');
  for (const key of Object.keys(TEMPLATES)) {
    log(`  ${key.padEnd(12)} - ${TEMPLATES[key].description}`, 'reset');
  }
  log('', 'reset');
  log('Examples:', 'cyan');
  log('  pnpm new-app app.dashboard', 'yellow');
  log('  pnpm new-app app.admin --template enterprise', 'yellow');
  log('  pnpm new-app app.simple --template minimal', 'yellow');
  log('', 'reset');
  log('Features by template:', 'cyan');
  for (const key of Object.keys(TEMPLATES)) {
    const tmpl = TEMPLATES[key];
    log(`  ${tmpl.name}:`, 'bright');
    for (const feature of tmpl.features) {
      log(`    ✓ ${feature}`, 'green');
    }
    log('', 'reset');
  }
}

async function main() {
  const { appName, template, overwrite } = parseArguments(process.argv);

  if (!appName) {
    log('❌ Error: Please provide an app name', 'red');
    showHelp();
    process.exit(1);
  }

  if (!appName.match(/^app\.[a-z]+(-[a-z]+)*$/)) {
    log(
      '❌ Error: App name must be in format "app.name" (e.g., app.dashboard, app.user-portal)',
      'red'
    );
    process.exit(1);
  }

  if (!TEMPLATES[template]) {
    log(`❌ Error: Unknown template "${template}"`, 'red');
    log('Available templates:', 'yellow');
    for (const key of Object.keys(TEMPLATES)) {
      log(`  - ${key}`, 'reset');
    }
    process.exit(1);
  }

  const templateConfig = TEMPLATES[template];
  // App directories live under apps/ named WITHOUT the `app.` prefix
  // (apps/admin, apps/client, …) while the package keeps the full
  // `@adopt-dont-shop/app.<slug>` name. The CLI arg is the full `app.<slug>`.
  const appSlug = appName.replace(/^app\./, '');
  const appRelPath = path.join('apps', appSlug);
  const appDir = path.join(ROOT_DIR, appRelPath);

  if (fs.existsSync(appDir) && !overwrite) {
    log(`❌ Error: App "${appName}" already exists. Use --overwrite to replace it.`, 'red');
    process.exit(1);
  }
  if (fs.existsSync(appDir) && overwrite) {
    fs.rmSync(appDir, { recursive: true, force: true });
    log(`🗑️ Removed existing app: ${appName}`, 'yellow');
  }

  log(`🚀 Creating new React app: ${appName}`, 'bright');
  log(`📋 Template: ${templateConfig.name} - ${templateConfig.description}`, 'cyan');
  log('', 'reset');

  const rootPackage = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const vars = {
    APP_NAME: appName,
    APP_SLUG: appSlug,
    // pnpm check:catalog requires every workspace's engines.node to equal the root's.
    NODE_ENGINE: rootPackage.engines.node,
    TEMPLATE_NAME: templateConfig.name,
    TEMPLATE_DESCRIPTION: templateConfig.description,
    // Features are inlined as a JS-array literal inside HomePage.tsx; Prettier
    // reformats it below.
    TEMPLATE_FEATURES_JSON: JSON.stringify(templateConfig.features),
  };

  log('📝 Generating configuration files...', 'blue');
  const written = [
    ...copyTemplateDir(path.join(TEMPLATES_DIR, 'common'), appDir, vars),
    ...copyTemplateDir(path.join(TEMPLATES_DIR, template), appDir, vars),
  ];
  log('💅 Formatting with Prettier...', 'blue');
  await formatFiles(written);

  // Empty scaffolding directories created by the legacy generator — keep so
  // downstream tooling that expects them still works.
  const emptyDirs = [
    path.join(appDir, 'public'),
    path.join(appDir, 'src', 'hooks'),
    path.join(appDir, 'src', 'services'),
    path.join(appDir, 'src', 'utils'),
    path.join(appDir, 'src', 'types'),
    path.join(appDir, 'src', 'test-utils'),
    path.join(appDir, 'src', '__tests__'),
  ];
  for (const dir of emptyDirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  registerWorkspace(appRelPath);

  printSuccess(appName, appRelPath, templateConfig);
  remindDevVolumesMount(appRelPath);
}

// The templates hold {{PLACEHOLDER}} tokens Prettier cannot parse, so format the rendered output
// instead; otherwise the app's lint (eslint-plugin-prettier) fails on the first run.
async function formatFiles(files) {
  const config = path.join(REPO_ROOT, '.prettierrc');
  for (const file of files) {
    const { inferredParser } = await prettier.getFileInfo(file);
    if (!inferredParser) {
      continue;
    }
    const options = await prettier.resolveConfig(file, { config });
    const source = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, await prettier.format(source, { ...options, filepath: file }));
  }
}

function printSuccess(appName, appRelPath, templateConfig) {
  log('', 'reset');
  log('🎉 Success!', 'green');
  log(`✨ Created React app: ${appName}`, 'bright');
  log(`📋 Template: ${templateConfig.name}`, 'cyan');
  log('', 'reset');
  log('🚀 Features included:', 'cyan');
  for (const feature of templateConfig.features) {
    log(`   ✓ ${feature}`, 'green');
  }
  log('', 'reset');
  log('📋 Next steps:', 'cyan');
  log(`   cd ${appRelPath}`, 'reset');
  log(`   pnpm install`, 'reset');
  log(`   pnpm dev`, 'reset');
  log('', 'reset');
}

main().catch(error => {
  log('❌ Error creating app:', 'red');
  log(error.message, 'red');
  process.exit(1);
});
