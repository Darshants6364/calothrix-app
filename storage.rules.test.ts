import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteObject, getBytes, ref, updateMetadata, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, describe, it } from 'vitest';

const PROJECT_ID = 'calotrix-storage-rules-test';
const STORAGE_RULES_PATH = resolve(process.cwd(), 'storage.rules');
const HAS_STORAGE_EMULATOR = Boolean(process.env.FIREBASE_STORAGE_EMULATOR_HOST);

function parseHostPort(raw?: string): { host: string; port: number } {
  if (!raw) return { host: '127.0.0.1', port: 9199 };
  const [host, portStr] = raw.split(':');
  return { host: host || '127.0.0.1', port: Number(portStr) || 9199 };
}

describe.skipIf(!HAS_STORAGE_EMULATOR)('Calotrix Firebase Storage Security Rules', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseHostPort(process.env.FIREBASE_STORAGE_EMULATOR_HOST);
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      storage: {
        host,
        port,
        rules: readFileSync(STORAGE_RULES_PATH, 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('1. Allows owner to upload, read, and delete an image under 5MB', async () => {
    const owner = testEnv.authenticatedContext('client_1', { email_verified: true });
    const fileRef = ref(owner.storage(), 'users/client_1/media/meal/plate1.jpg');
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

    await assertSucceeds(
      uploadBytes(fileRef, bytes, {
        contentType: 'image/jpeg',
        customMetadata: {
          ownerId: 'client_1',
          trainerId: 'trainer_1',
          sharedWithTrainer: 'false',
        },
      })
    );
    await assertSucceeds(getBytes(fileRef));
    await assertSucceeds(deleteObject(fileRef));
  });

  it('2. Denies non-image uploads and cross-user writes', async () => {
    const owner = testEnv.authenticatedContext('client_1', { email_verified: true });
    const badMimeRef = ref(owner.storage(), 'users/client_1/media/meal/script.html');
    await assertFails(
      uploadBytes(badMimeRef, new Uint8Array([60, 104, 116, 109, 108, 62]), {
        contentType: 'text/html',
      })
    );

    const attacker = testEnv.authenticatedContext('attacker', { email_verified: true });
    const victimRef = ref(attacker.storage(), 'users/client_1/media/meal/spoof.jpg');
    await assertFails(
      uploadBytes(victimRef, new Uint8Array([1, 2, 3]), {
        contentType: 'image/jpeg',
      })
    );
  });

  it('3. Grants trainer read ONLY when sharedWithTrainer is true and revokes when set to false', async () => {
    const owner = testEnv.authenticatedContext('client_1', { email_verified: true });
    const trainer = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const stranger = testEnv.authenticatedContext('stranger', { email_verified: true });
    const photoPath = 'users/client_1/media/checkin_front/front1.jpg';

    await assertSucceeds(
      uploadBytes(ref(owner.storage(), photoPath), new Uint8Array([0xff, 0xd8, 0xff]), {
        contentType: 'image/jpeg',
        customMetadata: {
          ownerId: 'client_1',
          trainerId: 'trainer_1',
          sharedWithTrainer: 'true',
        },
      })
    );

    await assertSucceeds(getBytes(ref(trainer.storage(), photoPath)));
    await assertFails(getBytes(ref(stranger.storage(), photoPath)));

    // Owner revokes photo sharing
    await assertSucceeds(
      updateMetadata(ref(owner.storage(), photoPath), {
        customMetadata: {
          ownerId: 'client_1',
          trainerId: 'trainer_1',
          sharedWithTrainer: 'false',
        },
      })
    );
    await assertFails(getBytes(ref(trainer.storage(), photoPath)));
  });

  it('4. Allows client read on trainer-sent chat photo only when sharedWithClient is true', async () => {
    const trainer = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const client = testEnv.authenticatedContext('client_1', { email_verified: true });
    const stranger = testEnv.authenticatedContext('stranger', { email_verified: true });
    const chatPhotoPath = 'users/trainer_1/media/chat/form_cue.jpg';

    await assertSucceeds(
      uploadBytes(ref(trainer.storage(), chatPhotoPath), new Uint8Array([0xff, 0xd8, 0xff]), {
        contentType: 'image/jpeg',
        customMetadata: {
          ownerId: 'trainer_1',
          clientId: 'client_1',
          sharedWithClient: 'true',
        },
      })
    );

    await assertSucceeds(getBytes(ref(client.storage(), chatPhotoPath)));
    await assertFails(getBytes(ref(stranger.storage(), chatPhotoPath)));
  });

  it('5. Allows compressed MP4 exercise_video uploads and denies executable/HTML uploads', async () => {
    const trainer = testEnv.authenticatedContext('trainer_1', { email_verified: true });
    const client = testEnv.authenticatedContext('client_1', { email_verified: true });
    const videoPath = 'users/trainer_1/media/exercise_video/bench_side.mp4';

    await assertSucceeds(
      uploadBytes(ref(trainer.storage(), videoPath), new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        contentType: 'video/mp4',
        customMetadata: {
          ownerId: 'trainer_1',
          sharedWithClient: 'true',
        },
      })
    );

    await assertSucceeds(getBytes(ref(client.storage(), videoPath)));

    const badPath = 'users/trainer_1/media/exercise_video/bad.html';
    await assertFails(
      uploadBytes(ref(trainer.storage(), badPath), new Uint8Array([60, 104, 116, 109, 108, 62]), {
        contentType: 'text/html',
      })
    );
  });
});
