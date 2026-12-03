    if (requestUrl.pathname === '/__e2e/playground-count') { response.writeHead(200, {'content-type':'application/json'}); response.end(JSON.stringify({count:globalThis.playgroundDispatches ?? 0})); return; }
    if (request.method === 'POST' && requestUrl.pathname === '/v1/responses') {
      globalThis.playgroundDispatches = (globalThis.playgroundDispatches ?? 0) + 1;
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (body.stream !== true || body.store !== false || body.tools?.[0]?.type !== 'image_generation' || body.tools?.[0]?.model !== 'gpt-image-2' || body.tool_choice?.type !== 'image_generation') {
        response.writeHead(400); response.end('Invalid image request contract'); return;
      }
      if (JSON.stringify(body.input).includes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB')) { response.writeHead(400); response.end('Old image payload replayed'); return; }
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
      const result = { id: 'resp_playground_fixture', object: 'response', status: 'completed', model: body.model, output: [{ id: 'image_playground_fixture', type: 'image_generation_call', status: 'completed', result: png }], usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: '+JSON.stringify({type:'response.created',response:{id:result.id,status:'in_progress'}})+'\n\n');
      if (JSON.stringify(body.input?.filter(item => item.role === 'user').at(-1)).includes('PLAYGROUND_HOLD')) return;
      const imageIndex = result.output?.findIndex(item => item.type === 'image_generation_call' && item.status === 'completed');
      const recoverImage = imageIndex >= 0;
      if (recoverImage) response.write('data: '+JSON.stringify({type:'response.output_item.done',output_index:imageIndex,item:result.output[imageIndex]})+'\n\n');
      response.end('data: '+JSON.stringify({type:'response.completed',response:recoverImage ? {...result,output:[]} : result})+'\n\n');
      return;
    }
