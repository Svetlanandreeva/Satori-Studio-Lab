import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectionsForCustomers } from '../customerForecasts.js';
const customer = {id:'buyer',email:'buyer@example.test',orders:[{id:'torch'}],leadIds:['buyer-lead']};
const c2 = {id:'other',email:'other@example.test',orders:[],leadIds:['other-lead']};
test('a linked manual quote complements rather than replaces the invoice forecast',()=>{
  const [buyer, other]=projectionsForCustomers([customer,c2],{
    forecasts:{'web:torch':{status:'approved',low:99850,high:99850}},
    deals:[{source:'manual',id:'quote',clientId:'order:torch',title:'Торшеры',stage:'Отправлено КП',amount:150000,paid:0},
      {source:'manual',id:'old',clientId:'order:torch',stage:'Завершено',amount:444,paid:0},
      {source:'manual',id:'unlinked',clientId:'not-linked',stage:'Отправлено КП',amount:99,paid:0}],
  });
  assert.equal(buyer.forecasts.length,2);
  assert.deepEqual(buyer.forecasts[1],{id:'manual:quote',status:'pending',low:150000,high:150000,quoteSent:true,title:'Торшеры'});
  assert.deepEqual(other.forecasts,[]);
});
test('manual records never match by name or ambiguous email',()=>{
  const crm={clients:[{id:'crm-client',email:customer.email}],deals:[{source:'manual',id:'quote',clientId:'crm-client',stage:'Отправлено КП',amount:100,paid:0}]};
  const found=projectionsForCustomers([customer,{...c2,email:customer.email}],crm);
  assert.equal(found[0].forecasts.length,0);
  assert.equal(found[1].forecasts.length,0);
  assert.equal(projectionsForCustomers([customer],null)[0].forecasts,null);
});
