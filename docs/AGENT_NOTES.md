# Agent Notes

## What the agent got wrong

- Some requirements needed clarification, especially date validation and ambiguous currency symbols.
- A few test assumptions were incorrect and had to be fixed.
- The agent sometimes added more implementation details than necessary.
- Optional features such as duplicate detection and the list endpoint were left out to stay within the time limit.

## What I corrected

I reviewed the work after each phase, clarified requirements, corrected test issues, and made sure the implementation followed the specification.

I also made sure PostgreSQL ran through Docker and kept the project focused on the actual assessment requirements.

## What I would do with two more days

- Run the evaluation with a real API key and improve the extraction prompt based on the results.
- Test more invoice formats and edge cases.
- Improve error handling and logging.
- Review the code and documentation for any remaining issues.

My main priority would be improving extraction accuracy and reliability rather than adding more features.