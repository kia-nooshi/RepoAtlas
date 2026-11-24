import {LightningElement} from 'lwc';
import Summary from 'c/summary';
import Missing from 'c/missingComponent';
import getInvoice from '@salesforce/apex/acme.InvoiceService.fetch';
import remote from '@salesforce/apex/vendor.Remote.load';
import invoice from '@salesforce/schema/acme__Invoice__c';
import amount from '@salesforce/schema/acme__Invoice__c.acme__Amount__c';
import standard from '@salesforce/schema/Account.Name';
import caption from '@salesforce/label/c.Invoice_Title';
import {getRecord} from 'lightning/uiRecordApi';
import {currency} from './helpers';
export default class InvoiceCard extends LightningElement {}
