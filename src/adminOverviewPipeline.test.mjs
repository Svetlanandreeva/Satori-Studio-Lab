import { test } from "node:test";
import assert from "node:assert/strict";
import {groupProjectPipeline, projectReceipts} from "./adminOverviewPipeline.mjs";

const project = (id, status, payments = [], extra = {}) => ({id, name:id, status, payments:payments.map(amount => ({amount})), ...extra});
const forecast = (id, status, low, high = low) => ({id,status,low,high});

test("production uses actual net payment, not a quoted price or status alone", () => {
  const projects = [
    project("paid","planned",[5000]), project("marked","in-progress",[],{price:10000}),
    project("refunded","in-progress",[5000,-5000]), project("paused","on-hold",[8000]),
    project("old","done",[20000]), project("stopped","canceled",[20000]),
  ];
  assert.deepEqual(groupProjectPipeline({projects}).production.map(row => row.id),["paid"]);
  assert.equal(projectReceipts(projects[2]),0);
});

test("merges stable order and lead aliases; ranges remain estimates; closed and paused stay out", () => {
  const projects = [
    project("paid","in-progress",[5000],{orderId:"paid-order",leadId:"paid-lead"}),
    project("pending","planned",[],{orderId:"pending-order",leadId:"pending-lead",price:675000}),
    project("old","done",[],{orderId:"old-order",leadId:"old-lead"}),
  ];
  const customers = [{name:"Customer",forecasts:[
    forecast("web:pending-order","pending",12000,15000),forecast("lead:pending-lead","pending",10000),
    forecast("web:paid-order","approved",30),forecast("lead:paid-lead","pending",30),
    forecast("lead:old-lead","pending",30),forecast("lead:paused","paused",99999),
    forecast("lead:declined","pending",40000), forecast("lead:spam","pending",40000),
    forecast("web:closed-order","approved",300),
    forecast("lead:independent","pending",1000),
  ]}];
  const orders = [
    {id:"closed-order",adminClosed:true},
    {id:"pending-order",amount:6000,crmStatus:"Отправлено КП"},
    {id:"invoice",amount:5000,crmStatus:"Ожидаем оплату",customer:{name:"Invoiced"}},
    {id:"raw",amount:900,crmStatus:"Ожидаем ответ"},
    {id:"invoiced-without-price",amount:0,crmStatus:"Ожидаем оплату"},
  ];
  const leads = [{id:"declined",status:"Отказ"},{id:"spam",isSpam:true}];
  const result = groupProjectPipeline({projects,customers,orders,leads});
  assert.deepEqual(result.production.map(row => row.id),["paid"]);
  assert.deepEqual(result.approved.map(({name,low}) => [name,low]), [["Invoiced",500000]]);
  assert.deepEqual(result.pending.map(({id,low,high}) => [id,low,high]), [["project:pending",1200000,1500000]]);
});

test("exact forecast and confirmed order give one amount; a range is not treated as an agreed invoice", () => {
  const projects = [project("job","planned",[],{orderId:"invoice",leadId:"quote"})];
  const orders = [{id:"invoice",amount:0,crmStatus:"Ожидаем оплату"}];
  const make = high => [{name:"Acme",forecasts:[forecast("lead:quote","pending",10000,high)]}];
  const {approved} = groupProjectPipeline({projects,orders,customers:make(10000)});
  assert.equal(approved[0].low,1000000);
  assert.equal(groupProjectPipeline({projects,orders,customers:make(15000)}).approved.length,0);
});

test("matches the exact source email across lead and order without merging other deals for that customer", () => {
  const orders = [{id:"order",originMailId:"mail-a",crmStatus:"Ожидаем оплату"}];
  const leads = [{id:"quote",mailId:"mail-a"},{id:"another",mailId:"mail-b"}];
  const customers = [{name:"Customer",forecasts:[
    forecast("lead:quote","pending",12000),forecast("web:order","approved",13000),forecast("lead:another","pending",12000),
  ]}];
  const result = groupProjectPipeline({projects:[],orders,leads,customers});
  assert.deepEqual(result.approved.map(({id,low}) => [id,low]), [["web:order",1300000]]);
  assert.equal(result.pending.length,0);
  assert.deepEqual(result.estimates.map(({id,low}) => [id,low]), [["lead:another",1200000]]);
});
