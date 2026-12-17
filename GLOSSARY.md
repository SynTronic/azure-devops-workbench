# Workbench for Azure DevOps

A VS Code extension for reviewing pull requests and browsing work items hosted in Azure DevOps Services. Its words
are Azure DevOps' own; where GitHub has another word for the same thing, that word is listed under _Avoid_.

## Language

### Pull requests

**Pull Request**:
A proposal to bring the commits of a source branch into a target branch. It is active, completed or abandoned, and
an active one may be a draft.
_Avoid_: Merge request; open, merged or closed as its states

**Reviewer**:
A person or a group asked to vote on a Pull Request.
_Avoid_: Assignee

**Vote**:
A Reviewer's current verdict on a Pull Request: approved, approved with suggestions, waiting for author, rejected, or
none yet.
_Avoid_: Review, review state

**Policy**:
A rule of the target branch that a Pull Request is evaluated against, either blocking completion or only informing.
_Avoid_: Check, status check, branch protection

**Thread**:
A discussion on a Pull Request, made of comments and carrying one status such as active or fixed. It belongs either to
lines of a changed file or to the Pull Request as a whole.
_Avoid_: Conversation, review comment

**Complete**:
To end a Pull Request by merging its source branch into its target branch.
_Avoid_: Merge, as the name of the action; a merge type is how the branches are joined

**Viewed**:
A reader's own mark that they have read a changed file. It is private to that reader and ends when the file changes.
_Avoid_: Reviewed

### Work items

**Work Item**:
A tracked piece of work of some type, such as a task, a bug or a user story. The types and the names of their states
depend on the project.
_Avoid_: Issue, ticket

**State Category**:
The meaning Azure DevOps gives to a Work Item's state whatever the project calls it: proposed, in progress, resolved,
completed or removed.
_Avoid_: Closed or Done, as a test for finished work

**Sprint**:
The time box a Work Item is planned for.
_Avoid_: Iteration, which Azure DevOps also uses for one push to a Pull Request; milestone
