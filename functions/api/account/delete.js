import { handleAccountDeletion } from '../../_lib/accountDeletion.js';

export async function onRequest(context) {
  return handleAccountDeletion(context);
}
