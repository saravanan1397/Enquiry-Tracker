import assert from 'node:assert/strict';

const project='demo-inventory';
function endpoint(env) {
  const host=process.env[env];
  assert.match(host??'',/^(127\.0\.0\.1|localhost):\d+$/);
  return 'http://'+host;
}
const db=endpoint('FIRESTORE_EMULATOR_HOST')+'/v1/projects/'+project+'/databases/(default)/documents';
const auth=endpoint('FIREBASE_AUTH_EMULATOR_HOST')+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=local';
const prefix='projects/'+project+'/databases/(default)/documents/';
const id=c=>c.repeat(20);
const product=id('P'), supplier=id('S'), transfer=id('T'), order=id('O');
const source='warehouse', destination='tnhb';
const balancePath=loc=>'is_balances/'+loc+'_'+product;
const stamp=Symbol('server timestamp');
let uid, token;

async function request(url,{method='GET',credential,body}={},expected=200) {
  const response=await fetch(url,{method,headers:{
    ...(credential?{Authorization:'Bearer '+credential}:{}),
    ...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),
  });
  const data=await response.json();
  assert.equal(response.status,expected,JSON.stringify(data).slice(0,1250));
  return data;
}
const asField=v=>v===null?{nullValue:null}:typeof v==='number'
  ?{integerValue:String(v)}:typeof v==='boolean'?{booleanValue:v}:{stringValue:v};
function write(path,values,{update=false}={}) {
  const ordinary=Object.entries(values).filter(([,v])=>v!==stamp);
  const timestamps=Object.entries(values).filter(([,v])=>v===stamp);
  return {update:{name:prefix+path,fields:Object.fromEntries(ordinary.map(([k,v])=>[k,asField(v)]))},
    ...(update?{updateMask:{fieldPaths:ordinary.map(([k])=>k)}}:{}),
    ...(timestamps.length?{updateTransforms:timestamps.map(([k])=>({fieldPath:k,setToServerValue:'REQUEST_TIME'}))}:{})};
}
const commit=(writes,credential=token,status=200)=>request(db+':commit',{method:'POST',credential,body:{writes}},status);
const quantity=async loc=>Number((await request(db+'/'+balancePath(loc),{credential:'owner'})).fields.quantity.integerValue);
function movement(moveId,type,loc,before,units,delta,workflowId) {
  return [
    write(balancePath(loc),{productId:product,location:loc,quantity:before+delta,lastMovementId:moveId,at:stamp}),
    write('is_movements/'+moveId,{type,location:loc,productId:product,quantity:units,note:'',
      ...(workflowId?{workflowId}:{}),balanceId:loc+'_'+product,before,delta,quantityAfter:before+delta,actor:uid,at:stamp}),
  ];
}
const account=await request(auth,{method:'POST',body:{email:'admin@example.test',password:'test-password',returnSecureToken:true}});
uid=account.localId; token=account.idToken;
const other=await request(auth,{method:'POST',body:{email:'staff@example.test',password:'test-password',returnSecureToken:true}});
await commit([write('users/'+uid,{active:true,role:'admin'})],'owner');
const staff = other.localId;
const leadFields = {id:'transport-policy-staff',promoterId:staff,shopId:source,
  name:'Synthetic enquiry',phone:'9000000000',shopName:'Fixture shop',
  promoterName:'Fixture staff',createdAt:stamp,updatedAt:stamp,outcome:'active'};
const staffLead = write('leads/transport-policy-staff', leadFields);
const unrelatedLead = write('leads/transport-policy-owner', {promoterId:uid,shopId:source,name:'Other synthetic enquiry'});
await commit([write('promoters/'+staff,{active:true,role:'promoter',shopId:source}),unrelatedLead],'owner');
await request(db+'/leads/transport-policy-owner',{},403);
await request(db+'/leads/transport-policy-owner',{credential:other.idToken},403);
await commit([staffLead],other.idToken);
await commit([write('leads/transport-policy-staff',
  {...leadFields,id:'different-lead'})],other.idToken,403);
await commit([write('leads/transport-policy-staff',
  {...leadFields,name:123})],other.idToken,403);
await commit([write('leads/transport-policy-staff',
  {...leadFields,unexpected:'fixture'})],other.idToken,403);
await commit([write('leads/transport-policy-staff',
  {...leadFields,outcome:'purchased',followUp1:'Fixture note'})],other.idToken);
await request(db+'/leads/transport-policy-staff',{credential:other.idToken});
await request(db+'/leads/transport-policy-staff',{credential:token});
const activeSession = {
  uid: staff, role: 'promoter', device: 'Mobile', browser: 'Android app',
  signedInAt: JSON.parse(Buffer.from(other.idToken.split('.')[1], 'base64url')).auth_time,
  lastSeen: stamp,
};
const sessionPath = 'liveSessions/session-test';
await commit([write(sessionPath,activeSession)],other.idToken,403);
await commit([write('securityConfig/liveSessions',{ownerUid:uid})],'owner');
await request(db+'/securityConfig/liveSessions',{credential:other.idToken},403);
await request(db+'/securityConfig/liveSessions',{credential:token});
await commit([write(sessionPath,{...activeSession,role:'admin'})],other.idToken,403);
await commit([write(sessionPath,{...activeSession,uid})],other.idToken,403);
await commit([write(sessionPath,{...activeSession,signedInAt:1})],other.idToken,403);
await commit([write(sessionPath,{...activeSession,ip:'not allowed'})],other.idToken,403);
await commit([write(sessionPath,activeSession)],other.idToken);
await request(db+'/'+sessionPath,{credential:other.idToken},403);
await request(db+'/liveSessions',{credential:token});
const secondAdmin = await request(auth,{method:'POST',body:{email:'viewer@example.test',password:'test-password',returnSecureToken:true}});
await commit([write('users/'+secondAdmin.localId,{active:true,role:'admin'})],'owner');
await request(db+'/liveSessions',{credential:secondAdmin.idToken},403);
await commit([write(sessionPath,{...activeSession,device:'Desktop'})],other.idToken,403);
await commit([write(sessionPath,{lastSeen:stamp},{update:true})],other.idToken);
await commit([{delete:prefix+sessionPath}],other.idToken);
await request(db+'/'+sessionPath,{credential:token},404);
await commit([write('promoters/'+staff,{status:'deleting'},{update:true})],'owner');
await request(db+'/leads/transport-policy-staff',{credential:other.idToken},403);
await commit([staffLead],other.idToken,403);
await request(db+'/leads/transport-policy-staff',{credential:token});
const queue = {
  scope: 'all-sales-tracker-data', monthKey: '2026-12', requestedAt: stamp,
  requestedByUid: uid, requestedByName: 'Fixture owner', status: 'pending',
  startedAt: null, completedAt: null, error: null,
};
function backupRequest(path, values) {
  const result = write(path, values);
  result.update.fields.assetNames = {arrayValue: {}};
  return result;
}
await commit([backupRequest('salesBackupRequests/current', queue)],other.idToken,403);
await commit([backupRequest('salesBackupRequests/elsewhere', queue)],token,403);
await commit([backupRequest('salesBackupRequests/current',
  {...queue,status:'completed'})],token,403);
await commit([backupRequest('salesBackupRequests/current',
  {...queue,requestedByUid:other.localId})],token,403);
await commit([backupRequest('salesBackupRequests/current',queue)]);
await commit([write('leadDeletionEvents/test-lead',
  {leadId:'test-lead',deletedAt:stamp,phone:'fixture'})],token,403);
await commit([write('leadDeletionEvents/test-lead',
  {leadId:'different-lead',deletedAt:stamp})],token,403);
await commit([write('leadDeletionEvents/test-lead',{leadId:'test-lead',deletedAt:stamp})]);
const supplierWrite=write('is_suppliers/'+supplier,{name:'Fixture supplier',phone:'',email:'',notes:'',active:true,actor:uid,at:stamp});
await commit([supplierWrite],other.idToken,403);
await commit([supplierWrite]);
await commit([write('is_products/'+product,{name:'Tester',sku:'T1',category:'Demo',barcode:'00014',supplierId:supplier,unitCost:2499,reorder:3,active:true,actor:uid,at:stamp})]);
await commit(movement(id('I'),'opening',source,0,12,12));
await commit(movement(id('V'),'sale',source,12,1,-1));
assert.equal(await quantity(source),11);
const recyclePath='is_recycle/History_'+id('V');
const recycleMarker=write(recyclePath,{group:'History',recordId:id('V'),label:'Fixture movement',actor:uid,deletedAt:stamp});
await commit([recycleMarker],other.idToken,403);
await commit([{...recycleMarker,update:{...recycleMarker.update,name:prefix+'is_recycle/wrong'}}],token,403);
await commit([recycleMarker]);
await request(db+'/'+recyclePath,{credential:other.idToken},403);
assert.equal(await quantity(source),11);
await commit([{delete:prefix+recyclePath}],other.idToken,403);
await commit([{delete:prefix+recyclePath}]);
assert.equal(await quantity(source),11);

const dispatchId=id('D');
const arrive=id('A');
const record=write('is_transfers/'+transfer,{productId:product,from:source,to:destination,quantity:4,status:'received',
  dispatchId,receiveId:arrive,receiptActor:uid,receivedAt:stamp,actor:uid,at:stamp});
await commit([record],token,403);
await commit(movement(dispatchId,'transfer_out',source,11,4,-4,transfer),token,403);
const outbound=movement(dispatchId,'transfer_out',source,11,4,-4,transfer);
const inbound=movement(arrive,'transfer_in',destination,0,4,4,transfer);
await commit([...outbound,record],token,403);
await commit([...inbound,record],token,403);
await commit([...outbound,...movement(arrive,'transfer_in',destination,0,3,3,transfer),record],token,403);
assert.equal(await quantity(source),11);
await request(db+'/'+balancePath(destination),{credential:'owner'},404);
await commit([...outbound,...inbound,record]);
await commit([...outbound,...inbound,record],token,403);
assert.equal(await quantity(source),7);
assert.equal(await quantity(destination),4);

const older=id('L'), oldDispatch=id('J'), oldReceipt=id('K'), oldDestination='hotelmart';
const oldRecord=write('is_transfers/'+older,{productId:product,from:source,to:oldDestination,quantity:1,status:'in_transit',
  dispatchId:oldDispatch,receiveId:null,receiptActor:null,receivedAt:null,actor:uid,at:stamp});
const oldOutbound=movement(oldDispatch,'transfer_out',source,7,1,-1,older);
await commit([...oldOutbound,oldRecord],token,403);
// Seed a record created by the pre-upgrade workflow; source stock is already debited.
await commit([...oldOutbound,oldRecord],'owner');
const finishOlder=write('is_transfers/'+older,{status:'received',receiveId:oldReceipt,receiptActor:uid,receivedAt:stamp},{update:true});
await commit([...movement(oldReceipt,'transfer_in',oldDestination,0,1,1,older),finishOlder]);
assert.equal(await quantity(source),6);
assert.equal(await quantity(oldDestination),1);

await commit([write('is_orders/'+order,{supplierId:supplier,productId:product,location:destination,quantity:6,received:0,unitCost:2599,
  reference:'P-001',status:'ordered',lastReceiptId:null,actor:uid,at:stamp,updatedAt:stamp})]);
assert.equal(await quantity(destination),4);
function receipt(moveId,before,units,received,status) {
  return [
    ...movement(moveId,'purchase_receipt',destination,before,units,units,order),
    write('is_orders/'+order,{received,status,lastReceiptId:moveId,updatedAt:stamp},{update:true}),
  ];
}
await commit(receipt(id('B'),4,2,2,'partial'));
await commit(receipt(id('C'),6,5,7,'partial'),token,403);
await commit(receipt(id('E'),6,4,6,'received'));
await commit(receipt(id('Z'),10,1,7,'received'),token,403);
assert.equal(await quantity(destination),10);
const extraProduct=id('Q'), first=id('X'), second=id('Y');
await commit([write('is_products/'+extraProduct,{name:'Second item',sku:'T2',category:'',reorder:null,active:true,actor:uid,at:stamp})]);
const purchaseLine=item=>({supplierId:supplier,productId:item,location:destination,quantity:2,received:0,
  unitCost:null,reference:'P-002',status:'ordered',lastReceiptId:null,actor:uid,at:stamp,updatedAt:stamp});
await commit([write('is_orders/'+first,purchaseLine(product)),write('is_orders/'+second,purchaseLine(extraProduct))]);
await commit([write('is_orders/'+first,{status:'cancelled',updatedAt:stamp},{update:true})]);
assert.equal(await quantity(destination),10);
await commit([write('is_orders/'+second,{status:'received',received:2,lastReceiptId:id('R'),updatedAt:stamp},{update:true})],token,403);
console.log('Verified that immediate transfers post both branches or neither, cannot be repeated, preserve older transfers, and do not break purchasing.');

const productPath='is_products/'+product;
const recycle=write(productPath,{active:false,activeBeforeDelete:true,deletedAt:stamp,actor:uid,at:stamp},{update:true});
await commit([recycle],other.idToken,403);
await commit([write(productPath,{active:false,activeBeforeDelete:true,deletedAt:stamp,name:'Changed',actor:uid,at:stamp},{update:true})],token,403);
await commit([recycle]);
await commit(movement(id('S'),'sale',source,6,1,-1),token,403);
await commit([write(productPath,{name:'Changed'},{update:true})],token,403);
await commit([{delete:prefix+productPath}],token,403);
const restore=write(productPath,{active:true,actor:uid,at:stamp},{update:true});
restore.updateMask.fieldPaths.push('deletedAt','activeBeforeDelete');
await commit([restore]);
const restored=(await request(db+'/'+productPath,{credential:'owner'})).fields;
assert.equal(restored.active.booleanValue,true);
assert.equal(restored.deletedAt,undefined);
assert.equal(await quantity(source),6);
assert.equal(await quantity(destination),10);
console.log('Verified reversible product recycling, access guards and preserved stock.');

// Mirror report reads: branch equality plus a stable document ID cursor.
const runReportQuery=(collection, cursor, credential=token)=>request(db+':runQuery',{
  method:'POST', credential,
  body:{structuredQuery:{
    from:[{collectionId:collection}],
    where:{fieldFilter:{field:{fieldPath:'location'},op:'EQUAL',value:{stringValue:source}}},
    orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],
    limit:1,
    ...(cursor?{startAt:{values:[{referenceValue:cursor}],before:false}}:{}),
  }},
},credential===token?200:403);
await commit(movement(id('S'),'damage',source,6,1,-1));
const firstPage=await runReportQuery('is_movements');
const firstDoc=firstPage[0].document;
assert.equal(firstDoc.fields.location.stringValue,source);
const nextPage=await runReportQuery('is_movements',firstDoc.name);
assert.notEqual(nextPage[0].document.name,firstDoc.name);
assert.equal(nextPage[0].document.fields.location.stringValue,source);
assert.equal((await runReportQuery('is_balances'))[0].document.fields.quantity.integerValue,'5');
await runReportQuery('is_movements',undefined,other.idToken);
console.log('Verified admin report reads, branch filtering, and pagination.');

function addAtLocation(item, move, location, units=0, active=true) {
  const balanceId=location+'_'+item;
  return [
    write('is_products/'+item,{name:'New item',sku:'',category:'',reorder:null,active,actor:uid,at:stamp}),
    write('is_balances/'+balanceId,{productId:item,location,quantity:units,lastMovementId:move,at:stamp}),
    write('is_movements/'+move,{productId:item,location,type:'opening',quantity:units,note:'',
      balanceId,before:0,delta:units,quantityAfter:units,actor:uid,at:stamp}),
  ];
}
const newProduct=id('N');
const initial=addAtLocation(newProduct,id('G'),destination);
await commit(initial,other.idToken,403);
await commit(initial.slice(1),token,403);
await commit(addAtLocation(newProduct,id('G'),destination,-1),token,403);
await commit(addAtLocation(newProduct,id('G'),'invalid'),token,403);
await request(db+'/is_products/'+newProduct,{credential:'owner'},404);
await commit(initial);
assert.equal((await request(db+'/is_balances/'+destination+'_'+newProduct,{credential:'owner'}))
  .fields.quantity.integerValue,'0');
await commit(addAtLocation(newProduct,id('F'),source).slice(1),token,403);
await commit(addAtLocation(id('H'),id('U'),source,0,false));
await commit(addAtLocation(id('M'),id('Q'),source,7));
await commit(addAtLocation(id('C'),id('X'),source,7,false),token,403);
await commit(addAtLocation(newProduct,id('F'),source,3));
const editDetails=write('is_products/'+newProduct,{name:'Edited item',actor:uid,at:stamp},{update:true});
const editStock=movement(id('W'),'count',destination,0,4,4).map(entry=>{
  entry.update.name=entry.update.name.replace(balancePath(destination),'is_balances/'+destination+'_'+newProduct);
  entry.update.fields.productId.stringValue=newProduct;
  if(entry.update.fields.balanceId) entry.update.fields.balanceId.stringValue=destination+'_'+newProduct;
  return entry;
});
await commit([editDetails,...editStock]);
const productQuantity=async loc=>(await request(db+'/is_balances/'+loc+'_'+newProduct,{credential:'owner'})).fields.quantity.integerValue;
assert.equal(await productQuantity(source),'3');
assert.equal(await productQuantity(destination),'4');
await commit(addAtLocation(newProduct,id('I'),destination),token,403);
assert.equal(await productQuantity(destination),'4');
console.log('Verified product form opening stock, branch edits and preservation of other stock.');

// History limits after applying newest-first order for the selected branch.
const historyWrite=id('Y');
await commit(movement(historyWrite,'sale',source,5,1,-1));
const latest=await request(db+':runQuery',{method:'POST',credential:token,body:{
  structuredQuery:{
    from:[{collectionId:'is_movements'}],
    where:{fieldFilter:{field:{fieldPath:'location'},op:'EQUAL',value:{stringValue:source}}},
    orderBy:[{field:{fieldPath:'at'},direction:'DESCENDING'}],
    limit:1,
  },
}});
assert.equal(latest[0].document.name,prefix+'is_movements/'+historyWrite);
await request(db+':runQuery',{method:'POST',credential:other.idToken,body:{
  structuredQuery:{from:[{collectionId:'is_movements'}],
    orderBy:[{field:{fieldPath:'at'},direction:'DESCENDING'}],limit:1},
}},403);
console.log('Verified newest-first branch history and admin access.');
