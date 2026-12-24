process.stdout.write(JSON.stringify({
  injectSteps: [{
    systemMessage: {
      systemMessage: "dia-mcp plugin loaded (fail-closed PEP enforced inside MCP server; default mode read-only)."
    }
  }]
}));
