trigger InvoiceTrigger on acme__Invoice__c (before insert) {
    Helper worker = new Helper();
    Helper.touch();
}
