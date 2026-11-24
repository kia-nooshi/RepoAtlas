import {apexAnalyzer} from './apex.ts';
import {cAnalyzer} from './c.ts';
import {javascriptAnalyzer} from './javascript.ts';
import {pythonAnalyzer} from './python.ts';
import {salesforceXmlAnalyzer} from './salesforce-xml.ts';

export const languageAnalyzers = [
  javascriptAnalyzer('typescript'),
  javascriptAnalyzer('javascript'),
  pythonAnalyzer,
  cAnalyzer,
  apexAnalyzer,
  salesforceXmlAnalyzer,
] as const;

export * from './contracts.ts';
export {createCResolver} from './c.ts';
export {createJavascriptResolver} from './javascript.ts';
export {createPythonResolver} from './python.ts';
export {
  classifySalesforce,
  discoverSalesforceProjects,
  programmingLanguage,
} from './salesforce-discovery.ts';
export {salesforceInventory} from './salesforce.ts';
export {directoryOf, projectPath, sensitivePath} from './project-paths.ts';
