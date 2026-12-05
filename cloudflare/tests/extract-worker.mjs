import { extractHtml, staminaPlans } from '../worker/extract.mjs';
export default { async fetch(request) {
 const data = await request.json();
 return Response.json(data.id === 'stamina' ? await staminaPlans(data.html) : await extractHtml(data.html, data.id, data.url));
} };
