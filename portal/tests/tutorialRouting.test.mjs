import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  TUTORIAL_DEVICE_IDS,
  TUTORIAL_TOPIC_IDS,
  buildDocsHash,
  parseDocsQuery,
  resolveDefaultTutorialDevice,
} from '../src/utils/tutorialRouting.ts';

const PORTAL_ROOT = path.resolve(import.meta.dirname, '..');

describe('tutorialRouting', () => {
  it('maps every VisitorPlatform to the expected tutorial device track', () => {
    assert.equal(resolveDefaultTutorialDevice('windows'), 'windows');
    assert.equal(resolveDefaultTutorialDevice('mac-arm64'), 'macos');
    assert.equal(resolveDefaultTutorialDevice('mac-intel'), 'macos');
    assert.equal(resolveDefaultTutorialDevice('mac-unknown'), 'macos');
    assert.equal(resolveDefaultTutorialDevice('android-foss'), 'android-foss');
    assert.equal(resolveDefaultTutorialDevice('android-full'), 'android-full');
    assert.equal(resolveDefaultTutorialDevice('harmony-next'), 'ios-harmony');
    assert.equal(resolveDefaultTutorialDevice('ios'), 'ios-harmony');
    assert.equal(resolveDefaultTutorialDevice('other'), 'windows');
  });

  it('parses and builds #/docs query hashes safely while sanitizing invalid inputs', () => {
    assert.deepEqual(parseDocsQuery('device=android-foss&topic=pit-hub'), {
      device: 'android-foss',
      topic: 'pit-hub',
    });
    assert.deepEqual(parseDocsQuery('?device=MACOS&topic=TROUBLESHOOTING'), {
      device: 'macos',
      topic: 'troubleshooting',
    });
    assert.deepEqual(parseDocsQuery('device=invalid&topic=nope'), {
      device: null,
      topic: null,
    });

    assert.equal(buildDocsHash(null, 'onboarding'), '#/docs');
    assert.equal(buildDocsHash('android-foss', 'onboarding'), '#/docs?device=android-foss');
    assert.equal(buildDocsHash(null, 'pit-hub'), '#/docs?topic=pit-hub');
    assert.equal(
      buildDocsHash('ios-harmony', 'troubleshooting'),
      '#/docs?device=ios-harmony&topic=troubleshooting',
    );
  });

  it('contains all 5 device tracks and 6 topic areas with zero dead local MD links', () => {
    const activeFiles = [
      'src/data/portalContent.ts',
      'src/data/tutorialData.ts',
      'src/components/guide/PortalFooter.tsx',
      'src/components/guide/ClosingCtaSection.tsx',
      'src/components/guide/UserGuideSection.tsx',
      'src/components/guide/TutorialCenterView.tsx',
    ];

    for (const rel of activeFiles) {
      const content = fs.readFileSync(path.join(PORTAL_ROOT, rel), 'utf8');
      assert.equal(
        /USER_GUIDE|PIT_HUB_GUIDE/.test(content),
        false,
        `Found retired local guide reference in ${rel}`,
      );
    }

    const dataSrc = fs.readFileSync(path.join(PORTAL_ROOT, 'src/data/tutorialData.ts'), 'utf8');
    for (const devId of TUTORIAL_DEVICE_IDS) {
      assert.ok(
        dataSrc.includes(`id: '${devId}'`),
        `Missing device tutorial track: ${devId}`,
      );
    }
    for (const topicId of TUTORIAL_TOPIC_IDS) {
      assert.ok(
        dataSrc.includes(`id: '${topicId}'`),
        `Missing topic tutorial area: ${topicId}`,
      );
    }
  });
});
