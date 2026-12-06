import type { Connector } from "./types";
import { githubConnector } from "./github";
const connectors: Connector[] = [githubConnector];
export function getConnectors() { return connectors; }
export function getConnector(id: string) { return connectors.find((connector) => connector.id === id); }
