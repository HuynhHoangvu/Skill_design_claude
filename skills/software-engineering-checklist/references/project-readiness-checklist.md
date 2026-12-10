# Project Readiness Checklist (64 items, 6 stages)

Use this when Vu starts a new project/system, or asks whether something is ready for production.

## 1. Business & Requirements (8)
- Define the problem and product goal
- Identify the target user group
- Map the business workflow
- Define business rules
- Define MVP and project scope
- Define functional requirements
- Define non-functional requirements
- Identify edge cases and risks

## 2. System Design (12)
- Choose the appropriate architecture
- Draw the system architecture diagram
- Define module boundaries
- Design the ERD
- Design the state machine for key business flows
- Design the API contract
- Design the permission matrix
- Define transaction boundaries
- Design concurrency and idempotency handling
- Identify caching and background job needs
- Design third-party integrations
- Threat modeling and data protection

## 3. Project Foundation (12)
- Initialize repository and project structure
- Set up coding standards
- Set up environment configuration
- Set up database migrations
- Set up authentication and authorization
- Set up validation and error handling
- Set up logging and request ID
- Set up API documentation
- Set up testing framework
- Set up Docker and local environment
- Set up CI/CD
- Set up secrets management

## 4. Development & Quality (11)
- Develop core business flows
- Test business logic
- Test database constraints and transactions
- Integration testing
- E2E testing
- Test resource-level authorization
- Test error handling, timeout, retry
- Test concurrency
- Security and dependency testing
- Performance testing
- Code review and update documentation

## 5. Production Readiness (12)
- Set up staging
- Set up domain and HTTPS
- Verify production configuration
- Set up automated backups
- Test database restore
- Set up health checks
- Set up error monitoring
- Set up metrics and alerting
- Load testing
- Prepare rollback strategy
- Prepare incident runbook
- Smoke test after deployment

## 6. Operation & Improvement (9)
- Monitor latency, traffic, errors, saturation
- Monitor business metrics
- Monitor infrastructure cost
- Review user feedback
- Analyze production errors
- Review technical debt
- Update dependencies and security patches
- Verify backups periodically
- Review bottlenecks and scaling needs

---
When Vu describes a new project, check which of these 6 stages he's actually thought through vs. skipped (most people jump straight to stage 3/4). Point out the gap plainly rather than silently filling it in for him.
